/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ParcelDetailWorkbenchesHub.unit.test.tsx
 * PURPOSE:
 *   Unit and JSDOM integration tests verifying the consolidated 7-tab
 *   layout on ParcelDetailPage (6 primary tabs + Specialised Workbenches hub),
 *   shared registry ?tab= deep-link resolution for all 16 legacy tab IDs,
 *   and relocation of the Outdoor Advertising launcher out of the header bar
 *   into the Specialised Workbenches hub.
 *
 * RESPONSIBILITIES:
 *   - Verify PARCEL_TOP_LEVEL_TABS exposes 6 primary tabs + Specialised Workbenches
 *   - Verify resolveParcelTabFromQuery resolves all 16 legacy ?tab= IDs with zero fallbacks
 *   - Verify ParcelDetailPage renders 7 top-level tabs and no Outdoor Advertising header button
 *   - Verify ?tab=energy_compliance, ?tab=pbsa_student, ?tab=liquor_siting activate the hub & matching workbench
 *   - Verify clicking a workbench updates ?tab= and Outdoor Advertising navigates to /app/planning?tab=outdoor_advertising
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for ParcelDetailPage tab consolidation.
 *
 * KEY ELEMENTS:
 *   - resolveParcelTabFromQuery registry tests
 *   - JSDOM MemoryRouter tests for ParcelDetailPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/app/ParcelDetailPage
 *
 * DATA FLOW:
 *   Input: synthetic parcel record, URL query strings
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created alongside ParcelDetailPage tab & workbenches hub consolidation.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { terminate } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import {
  PARCEL_PRIMARY_TABS,
  PARCEL_TOP_LEVEL_TABS,
  PARCEL_WORKBENCHES,
  WORKBENCHES_TAB_ID,
  resolveParcelTabFromQuery,
} from '../ParcelDetailPage';

const MOCK_PARCEL = {
  id: 'cct-104958',
  erfNumber: '104958',
  allotmentArea: 'CLAREMONT',
  suburb: 'CLAREMONT',
  address: '24 Main Road, Claremont',
  zoning: 'SR1',
  zoningCategory: 'Residential',
  center: { lat: -33.9806, lng: 18.4653 },
  properties: {
    SHAPE_Area: 620,
    OFFICIAL_VALUE: 4_500_000,
  },
  provenance: {
    verificationStatus: 'verified-source-record' as const,
    sourceName: 'City of Cape Town Open Data Portal',
  },
};

const GUEST_AUTH_VALUE = {
  user: null,
  claims: null,
  loading: false,
  isAuthReady: true,
  googleAccessToken: null,
  signInWithGoogle: async () => {
    throw new Error('not implemented');
  },
  signUpWithEmail: async () => {},
  signInWithEmail: async () => {},
  logout: async () => {},
  isSuperAdmin: () => false,
  hasPermission: () => false,
  role: null,
  refreshCustomClaims: async () => {},
  logPermissionDeniedError: () => {},
};

async function withDom(
  url: string,
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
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
      await new Promise((r) => setTimeout(r, 40));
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

describe('ParcelDetailPage tab registry & workbenches hub', () => {
  it('defines 6 primary tabs, 7 top-level tabs, and 11 specialized workbenches in the shared registry', () => {
    assert.deepEqual(
      PARCEL_PRIMARY_TABS.map((t) => t.id),
      ['summary', 'zoning', 'risk', 'market', 'context', 'provenance'],
    );
    assert.deepEqual(
      PARCEL_TOP_LEVEL_TABS.map((t) => t.label),
      [
        'Summary',
        'Zoning & Land Use',
        'Risk Analysis',
        'Market & Valuation',
        'Context & Accessibility',
        'Provenance',
        'Specialised Workbenches',
      ],
    );
    assert.equal(PARCEL_TOP_LEVEL_TABS.length, 7);
    assert.equal(PARCEL_WORKBENCHES.length, 11);

    // Every primary tab resolves directly
    for (const tab of PARCEL_PRIMARY_TABS) {
      assert.deepEqual(resolveParcelTabFromQuery(tab.id), {
        topLevelTab: tab.id,
        workbenchId: null,
      });
    }

    // Every specialized workbench (including energy_compliance, pbsa_student, liquor_siting) resolves to workbenches hub
    for (const wb of PARCEL_WORKBENCHES) {
      assert.deepEqual(resolveParcelTabFromQuery(wb.id), {
        topLevelTab: WORKBENCHES_TAB_ID,
        workbenchId: wb.id,
      });
    }

    assert.equal(resolveParcelTabFromQuery('nonexistent_tab'), null);
  });

  it('renders 7 top-level tabs with no Outdoor Advertising button in header and resolves deep links for energy_compliance, pbsa_student, and liquor_siting', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      for (const deepLinkTab of ['energy_compliance', 'pbsa_student', 'liquor_siting', 'social_facility'] as const) {
        await withDom(
          `http://localhost/app/parcel/cct-104958?tab=${deepLinkTab}`,
          async ({ container, render }) => {
            const { ParcelDetailPage } = await import('../ParcelDetailPage');
            let currentSearch = '';
            let planningLocation: { pathname: string; search: string; state: unknown } | null = null;

            const LocationTracker = () => {
              const loc = useLocation();
              currentSearch = loc.search;
              return null;
            };

            const PlanningSpy = () => {
              const loc = useLocation();
              planningLocation = { pathname: loc.pathname, search: loc.search, state: loc.state };
              return React.createElement('div', { 'data-testid': 'planning-spy' }, 'Planning Studio');
            };

            await render(
              React.createElement(
                AuthContext.Provider,
                { value: GUEST_AUTH_VALUE },
                React.createElement(
                  ConnectionHealthProvider,
                  null,
                  React.createElement(
                    CompareProvider,
                    { autoHydrate: false },
                    React.createElement(
                      MemoryRouter,
                      { initialEntries: [`/app/parcel/cct-104958?tab=${deepLinkTab}`] },
                      React.createElement(LocationTracker),
                      React.createElement(
                        Routes,
                        null,
                        React.createElement(Route, {
                          path: '/app/parcel/:parcelId',
                          element: React.createElement(ParcelDetailPage, {
                            fetchParcelById: async () => MOCK_PARCEL as never,
                          }),
                        }),
                        React.createElement(Route, {
                          path: '/app/planning',
                          element: React.createElement(PlanningSpy),
                        }),
                      ),
                    ),
                  ),
                ),
              ),
            );

            // Header has exactly 7 top-level tabs and NO Outdoor Advertising button
            const header = container.querySelector('header');
            assert.ok(header, 'header must be rendered');
            const topLevelTabTriggers = Array.from<Element>(
              header.querySelectorAll('[role="tab"]'),
            );
            assert.equal(topLevelTabTriggers.length, 7, 'must render exactly 7 top-level tabs');
            assert.equal(
              header.textContent?.includes('Outdoor Advertising'),
              false,
              'Outdoor Advertising button must not appear in the parcel header bar',
            );

            // Specialised Workbenches top-level tab is active (NOT Summary)
            const workbenchesTrigger = topLevelTabTriggers.find((el) =>
              el.textContent?.includes('Specialised Workbenches'),
            );
            assert.ok(workbenchesTrigger, 'Specialised Workbenches tab trigger must exist');
            assert.equal(
              workbenchesTrigger.getAttribute('data-state'),
              'active',
              `?tab=${deepLinkTab} must activate Specialised Workbenches tab`,
            );

            const summaryTrigger = topLevelTabTriggers.find((el) =>
              el.textContent?.trim() === 'Summary',
            );
            assert.equal(
              summaryTrigger?.getAttribute('data-state'),
              'inactive',
              `?tab=${deepLinkTab} must not fall back to Summary`,
            );

            // Matching workbench button in categorized picker is selected
            const activeWorkbenchBtn = container.querySelector(
              `button[data-workbench-id="${deepLinkTab}"]`,
            );
            assert.ok(activeWorkbenchBtn, `workbench button for ${deepLinkTab} must render`);
            assert.equal(activeWorkbenchBtn.getAttribute('aria-pressed'), 'true');

            // On one pass, verify switching workbenches updates ?tab= and launching Outdoor Advertising passes selectedErf
            if (deepLinkTab === 'liquor_siting') {
              const inclusionaryBtn = container.querySelector(
                'button[data-workbench-id="inclusionary"]',
              ) as HTMLButtonElement | null;
              assert.ok(inclusionaryBtn, 'Inclusionary Calculator workbench button must render');
              await act(async () => {
                inclusionaryBtn.click();
              });
              assert.equal(
                new URLSearchParams(currentSearch).get('tab'),
                'inclusionary',
                'selecting a workbench must update URL ?tab= query param',
              );

              const outdoorAdvBtn = container.querySelector(
                'button[data-workbench-id="outdoor_advertising"]',
              ) as HTMLButtonElement | null;
              assert.ok(outdoorAdvBtn, 'Outdoor Advertising launcher must render in workbenches hub');
              await act(async () => {
                outdoorAdvBtn.click();
              });
              assert.ok(planningLocation, 'Outdoor Advertising launcher must navigate to /app/planning');
              assert.equal(planningLocation.pathname, '/app/planning');
              assert.equal(
                new URLSearchParams(planningLocation.search).get('tab'),
                'outdoor_advertising',
              );
              const navState = planningLocation.state as {
                selectedErf?: { id?: string };
                initialTab?: string;
              };
              assert.equal(navState?.selectedErf?.id, 'cct-104958');
              assert.equal(navState?.initialTab, 'outdoor_advertising');
            }
          },
        );
      }
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

after(async () => {
  try {
    await terminate(db);
  } catch {
    // ignore cleanup errors if Firestore was not initialized
  }
});
