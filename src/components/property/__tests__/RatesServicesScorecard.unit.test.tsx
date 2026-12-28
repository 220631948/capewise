/**
 * ============================================================
 * FILE: src/components/property/__tests__/RatesServicesScorecard.unit.test.tsx
 * PURPOSE:
 *   Component-level unit tests for `RatesServicesScorecard` verifying
 *   hydrated parcel prop injection, zero redundant cadastre lookups,
 *   header parcel identity display, and fail-closed unavailable/error states.
 *
 * RESPONSIBILITIES:
 *   - Verify injected `parcel` prop renders statutory rates and ERF/suburb header
 *     without triggering any `getLiveErfRecordById` / `fetch` request
 *   - Verify a parcel lacking `OFFICIAL_VALUE` renders the
 *     `Insufficient Verified Valuation for Rates Scorecard` state and never
 *     displays `ERF 1554` or `R4,850,000`
 *   - Verify an explicit `error` prop renders an alert state with the Rates
 *     Calculator fallback action
 *   - Verify synthetic `demo-unverified` parcels are refused for statutory rates
 *
 * ARCHITECTURE ROLE:
 *   Automated regression guard for statutory rates integrity on ParcelDetailPage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { RatesServicesScorecard } from '@/components/property/RatesServicesScorecard';

async function withDom(run: (dom: JSDOM, container: HTMLElement, fetchCalls: string[]) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/parcel/cct-501',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEvent = globalThis.Event;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  const fetchCalls: string[] = [];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).fetch = async (input: unknown) => {
    fetchCalls.push(String(input));
    throw new Error('Unexpected network request when parcel prop is injected');
  };

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container, fetchCalls);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('RatesServicesScorecard', () => {
  it('uses injected parcel prop, displays ERF number and suburb in header, and makes zero cadastre requests', async () => {
    await withDom(async (_dom, container, fetchCalls) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const hydratedParcel = {
        id: 'cct-501',
        erfNumber: '4821',
        allotmentArea: 'Newlands',
        center: { lat: -33.978, lng: 18.462 },
        zoning: 'Single Residential 1',
        properties: {
          OFFICIAL_VALUE: 3_600_000,
        },
        provenance: {
          sourceName: 'City of Cape Town Open Data',
          sourceId: 'cct-cadastre',
          recordId: 'cct-501',
          geometryType: 'Polygon',
          fetchedAt: '2026-12-27T00:00:00.000Z',
          verifiedAt: '2026-12-27T00:00:00.000Z',
          verificationStatus: 'verified-source-record' as const,
          displayMode: 'live-api' as const,
        },
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-501'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(RatesServicesScorecard, {
                    parcel: hydratedParcel,
                    isLoading: false,
                    error: null,
                  }),
                })
              )
            )
          );
        });

        assert.strictEqual(fetchCalls.length, 0, 'must not call getLiveErfRecordById/fetch when parcel prop is injected');
        const text = container.textContent || '';
        assert.ok(text.includes('CoCT Statutory Tariffs'), 'must render scorecard header');
        assert.ok(text.includes('ERF 4821'), 'header must display loaded parcel ERF number');
        assert.ok(text.includes('Newlands'), 'header must display loaded parcel suburb');
        assert.ok(!text.includes('ERF 1554'), 'must never render hardcoded Green Point ERF 1554');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('renders Insufficient Verified Valuation state for parcel lacking OFFICIAL_VALUE without showing ERF 1554 or R4,850,000', async () => {
    await withDom(async (dom, container, fetchCalls) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      // Even if localStorage has a cached Green Point parcel, it must not leak
      dom.window.localStorage.setItem(
        'capewise_active_parcel',
        JSON.stringify({
          id: 'wcgp-105234',
          erfNumber: '1554',
          allotmentArea: 'Green Point',
          properties: { OFFICIAL_VALUE: 4_850_000 },
        })
      );

      const unvaluedParcel = {
        id: 'cct-909',
        erfNumber: '909',
        allotmentArea: 'Observatory',
        center: { lat: -33.938, lng: 18.473 },
        zoning: 'Single Residential 1',
        properties: {
          OFFICIAL_VALUE: null,
        },
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-909'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(RatesServicesScorecard, {
                    parcel: unvaluedParcel,
                    isLoading: false,
                    error: null,
                  }),
                })
              )
            )
          );
        });

        assert.strictEqual(fetchCalls.length, 0, 'must not trigger fallback cadastre fetch');
        const text = container.textContent || '';
        assert.ok(
          text.includes('Insufficient Verified Valuation for Rates Scorecard'),
          'must render insufficient valuation empty state'
        );
        assert.ok(text.includes('Open Rates Calculator'), 'must keep Rates Calculator action available');
        assert.ok(!text.includes('ERF 1554'), 'must never show ERF 1554');
        assert.ok(
          !text.includes('4,850,000') && !text.includes('4 850 000'),
          'must never show R4,850,000'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('renders explicit error state with Rates Calculator fallback when error prop is set', async () => {
    await withDom(async (_dom, container, fetchCalls) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-404'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(RatesServicesScorecard, {
                    parcel: null,
                    isLoading: false,
                    error: 'The requested parcel record could not be found in the live cadastre registry.',
                  }),
                })
              )
            )
          );
        });

        assert.strictEqual(fetchCalls.length, 0, 'must not trigger cadastre fetch when error prop is provided');
        const alertEl = container.querySelector('[role="alert"]');
        assert.ok(alertEl, 'error state must render role="alert"');
        const text = container.textContent || '';
        assert.ok(text.includes('Rates Scorecard Unavailable'));
        assert.ok(text.includes('could not be found in the live cadastre registry'));
        assert.ok(text.includes('Open Rates Calculator'));
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('refuses synthetic demo-unverified parcel records for statutory rates calculations', async () => {
    await withDom(async (_dom, container, fetchCalls) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const syntheticParcel = {
        id: 'wcgp-105234',
        erfNumber: '1554',
        allotmentArea: 'Green Point',
        center: { lat: -33.9114, lng: 18.4116 },
        zoning: 'MU2',
        properties: { OFFICIAL_VALUE: 4_850_000 },
        provenance: {
          sourceName: 'Demo Fixture',
          sourceId: 'demo',
          recordId: 'wcgp-105234',
          geometryType: 'Polygon',
          fetchedAt: '2026-12-27T00:00:00.000Z',
          verifiedAt: null,
          verificationStatus: 'demo-unverified' as const,
          displayMode: 'demo-geometry' as const,
        },
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/wcgp-105234'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/parcel/:parcelId',
                  element: React.createElement(RatesServicesScorecard, {
                    parcel: syntheticParcel,
                    isLoading: false,
                    error: null,
                  }),
                })
              )
            )
          );
        });

        assert.strictEqual(fetchCalls.length, 0);
        const text = container.textContent || '';
        assert.ok(text.includes('Insufficient Verified Valuation for Rates Scorecard'));
        assert.ok(!text.includes('CoCT Statutory Tariffs'));
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
