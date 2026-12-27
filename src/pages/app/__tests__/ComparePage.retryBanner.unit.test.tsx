/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.retryBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ComparePage clears its scenario weighting loading
 *   banner once active parcel hydrations settle, displays a retry control
 *   when one or more parcels fail hydration, and recovers via column or
 *   banner retry without a page reload.
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter + CompareProvider (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ComparePage } from '../ComparePage';
import { AuthProvider } from '@/contexts/AuthContext';
import { CompareProvider, COMPARE_STORAGE_KEY } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

function makeLiveRecord(id: string, valuation: number, extentM2: number) {
  return {
    id: `wcgp-${id}`,
    erfNumber: id,
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    center: { lng: 18.385, lat: -33.918 },
    geometry: { type: 'Point', coordinates: [18.385, -33.918] },
    zoning: 'SR1',
    zoningCategory: 'Single Residential',
    marketValuation: valuation,
    extentM2,
    provenance: {
      sourceId: 'cct-cadastre',
      sourceName: 'City of Cape Town Open Data',
      retrievalTimestamp: '2026-12-26T10:00:00.000Z',
      verificationStatus: 'verified-source-record',
    },
  };
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/compare?erfs=cct-101,cct-202',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ComparePage hydration settlement and retry controls', () => {
  it('clears the loading banner once hydrations settle, shows a retry action on failure, and recovers on retry', async () => {
    await withDom(async ({ dom, container, render }) => {
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);

      let failParcel202 = true;
      const fetchCounts = new Map<string, number>();

      const mockFetcher = async (id: string) => {
        fetchCounts.set(id, (fetchCounts.get(id) ?? 0) + 1);
        if (id === '202' && failParcel202) {
          throw new Error('Upstream ODP 503');
        }
        return id === '101'
          ? makeLiveRecord('101', 3_000_000, 600)
          : makeLiveRecord('202', 5_000_000, 900);
      };

      await render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              CompareProvider,
              { fetcher: mockFetcher, autoHydrate: true },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare?erfs=cct-101,cct-202'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/compare',
                    element: React.createElement(ComparePage),
                  })
                )
              )
            )
          )
        )
      );

      // Let mount + auto-hydration settle
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      const scenarioSection = container.querySelector('section[aria-label="Scenario weighting"]');
      assert.ok(scenarioSection, 'must render Scenario weighting section');
      assert.ok(
        !scenarioSection!.textContent?.includes(
          'Loading live municipal parcel records for scenario ranking'
        ),
        'loading banner must clear once active hydrations settle'
      );

      const bannerRetryBtn = Array.from(scenarioSection!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry Failed Parcel')
      );
      assert.ok(
        bannerRetryBtn,
        'scenario weighting panel must show a Retry Failed Parcel button when a parcel fails'
      );

      // Column for cct-202 should also display the error message and a Retry button
      assert.ok(
        container.textContent?.includes('Upstream ODP 503'),
        'failed column must show the hydration error message'
      );

      // Recover on retry
      failParcel202 = false;
      await act(async () => {
        bannerRetryBtn!.click();
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.strictEqual(fetchCounts.get('202'), 2, 'retry must re-fetch only the failed parcel');
      assert.strictEqual(fetchCounts.get('101'), 1, 'already-hydrated parcel must not be refetched');
      assert.ok(
        !scenarioSection!.textContent?.includes('Retry Failed Parcel'),
        'retry alert must disappear after recovery'
      );
      assert.ok(
        scenarioSection!.textContent?.includes('Leading:'),
        'scenario ranking must populate after recovery'
      );
    });
  });
});
