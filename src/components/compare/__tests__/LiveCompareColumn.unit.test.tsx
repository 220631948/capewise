/**
 * ============================================================
 * FILE: src/components/compare/__tests__/LiveCompareColumn.unit.test.tsx
 * PURPOSE:
 *   Unit tests for LiveCompareColumn DMS 2015 permitted & consent uses
 *   rendering, statutory indicative notice display, CoCT municipal rates
 *   calculation from normalized/ODP valuation fields, and loading states.
 *
 * HARNESS: jsdom + React createRoot + act (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { LiveCompareColumn } from '../LiveCompareColumn';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { normalizeCompareParcelRecord } from '@/utils/compareParcelData';
import type { CompareItem } from '@/contexts/CompareContext';

async function renderToHtml(element: React.ReactElement): Promise<string> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/compare',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(ConnectionHealthProvider, null, element));
    });
    return container.textContent ?? '';
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('LiveCompareColumn DMS 2015 permitted uses & municipal rates', () => {
  const baseItem: CompareItem = {
    id: 'cct-555',
    type: 'parcel',
    title: 'ERF 555',
    projectId: null,
  };

  const mockIcon = () => React.createElement('span', null, 'icon');
  const mockProjectName = () => 'Not associated';
  const noopRemove = () => {};

  it('renders DMS 2015 primary permitted uses, consent uses summary, indicative notice, and monthly municipal rates for ODP parcels', async () => {
    const liveData = normalizeCompareParcelRecord({
      id: 'wcgp-555',
      erfNumber: '555',
      address: '22 Loop Street, Cape Town',
      suburb: 'Cape Town CBD',
      municipality: 'City of Cape Town',
      zoning: 'SR1',
      zoningCategory: 'Single Residential',
      extentM2: 720,
      marketValuation: 3200000,
      center: { lat: -33.9249, lng: 18.4241 },
    });

    const text = await renderToHtml(
      React.createElement(LiveCompareColumn, {
        item: baseItem,
        liveData,
        isLoading: false,
        getIcon: mockIcon,
        getProjectName: mockProjectName,
        onRemove: noopRemove,
      })
    );

    assert.ok(text.includes('Dwelling house'), 'must render DMS 2015 primary permitted uses');
    assert.ok(text.includes('DMS 2015 Consent Uses'), 'must render summary of DMS 2015 consent uses');
    assert.ok(
      text.includes('DMS 2015') && text.toLowerCase().includes('indicative'),
      'must display statutory DMS 2015 indicative notice'
    );
    assert.ok(!text.includes('DMS 2015 Primary UsesNot available from source'), 'must not hardcode null permitted uses');
    assert.ok(text.includes('Monthly Municipal Rates'), 'must render Monthly Municipal Rates for ODP marketValuation');
    assert.ok(text.includes('Total Utility + Rates Est.'), 'must render Total Utility + Rates Est.');
    assert.ok(text.includes('720'), 'must render parcel extent in m2');
  });

  it('resolves DMS 2015 rules when zoning is a descriptive label containing the code', async () => {
    const liveData = normalizeCompareParcelRecord({
      erfNumber: '777',
      zoning: 'General Business 1 (GB1)',
      marketValuation: 5000000,
    });

    const text = await renderToHtml(
      React.createElement(LiveCompareColumn, {
        item: { ...baseItem, id: 'cct-777', title: 'ERF 777' },
        liveData,
        isLoading: false,
        getIcon: mockIcon,
        getProjectName: mockProjectName,
        onRemove: noopRemove,
      })
    );

    assert.ok(/business premises/i.test(text), 'must resolve GB1 primary uses from descriptive zoning');
    assert.ok(text.includes('Monthly Municipal Rates'), 'must compute commercial rates for GB1');
  });

  it('renders fallback copy when liveData is unavailable', async () => {
    const text = await renderToHtml(
      React.createElement(LiveCompareColumn, {
        item: baseItem,
        liveData: null,
        isLoading: false,
        getIcon: mockIcon,
        getProjectName: mockProjectName,
        onRemove: noopRemove,
      })
    );

    assert.ok(text.includes('No market valuation available from source.'));
    assert.ok(!text.includes('Monthly Municipal Rates'));
    assert.ok(!text.includes('Retry'), 'must not render Retry button when there is no hydration error');
  });

  it('renders error message and invokes onRetry when Retry button is clicked after failed hydration', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/compare',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const retriedIds: string[] = [];
    const failedEntry = {
      id: 'cct-555',
      type: 'parcel' as const,
      title: 'ERF 555',
      projectId: null,
      notes: null,
      hydrationStatus: 'error' as const,
      hydrationError: 'Municipal service timeout',
      erfNumber: '555',
      address: null,
      suburb: null,
      allotmentArea: null,
      municipality: null,
      center: null,
      geometry: null,
      extentM2: null,
      valuationZar: null,
      monthlyRatesZar: null,
      totalMonthlyUtilityEstimateZar: null,
      valuationBand: null,
      zoningCode: null,
      zoningName: null,
      zoningCategory: null,
      zoningScheme: null,
      dmsRules: null,
      provenance: {
        sourceId: 'unverified-stub',
        sourceName: 'Pending live municipal lookup',
        retrievedAt: '2026-12-26T10:00:00.000Z',
        verificationStatus: 'unverified',
      },
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(LiveCompareColumn, {
              item: baseItem,
              entry: failedEntry,
              getIcon: mockIcon,
              getProjectName: mockProjectName,
              onRemove: noopRemove,
              onRetry: (id) => {
                retriedIds.push(id);
              },
            })
          )
        );
      });

      const text = container.textContent ?? '';
      assert.ok(text.includes('Municipal service timeout'), 'must display hydration error message');

      const retryButton = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((btn) => (btn.textContent ?? '').includes('Retry'));
      assert.ok(retryButton, 'must render a Retry button on failed hydration');

      await act(async () => {
        retryButton!.click();
      });

      assert.deepStrictEqual(retriedIds, ['cct-555'], 'clicking Retry must invoke onRetry with item.id');
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
