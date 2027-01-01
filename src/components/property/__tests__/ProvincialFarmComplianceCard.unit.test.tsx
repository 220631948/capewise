/**
 * ============================================================
 * FILE: src/components/property/__tests__/ProvincialFarmComplianceCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ProvincialFarmComplianceCard verifying resilient farm search:
 *   inline error alert with retry recovery when loadSeedCollection rejects, and
 *   a clear zero-results empty state when no farms match.
 *
 * RESPONSIBILITIES:
 *   - Simulate a loadSeedCollection rejection and assert an inline error alert
 *     (role="alert") with a Retry Search button renders
 *   - Recover the loader, click Retry Search, and assert matching farms render
 *   - Search for a non-existent farm and assert a zero-results status notice renders
 *
 * ARCHITECTURE ROLE:
 *   Automated React 19 + jsdom component test for ProvincialFarmComplianceCard.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/property/ProvincialFarmComplianceCard
 *   - @/services/provincialFarmService
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify farm search error recovery and empty-results UI.
 * ============================================================
 */

import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { FeatureCollection, Geometry } from 'geojson';
import { ProvincialFarmComplianceCard } from '@/components/property/ProvincialFarmComplianceCard';
import {
  setProvincialFarmSeedLoaderForTest,
  type ProvincialFarmFeatureProperties,
} from '@/services/provincialFarmService';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

const SAMPLE_PARCEL: ParcelDetailRecord = {
  id: 'wcgp-W053C009000000000162000440',
  erfNumber: '44/162',
  allotmentArea: 'BEAUFORT WEST RD (Beaufort West)',
  municipality: 'Beaufort West',
  zoning: 'Agricultural',
  areaSqm: 450_000,
  center: { lng: 22.5829, lat: -32.3567 },
  properties: {
    PRCL_KEY: 'W053C009000000000162000440',
    FARM_NAME: 'BEAUFORT WEST Farm',
    PORTION_NO: '44/162',
    RD_name: 'BEAUFORT WEST',
    DISTRICT: 'Central Karoo',
    MUNICNAME: 'Beaufort West',
    AREA_M2: 450_000,
    isProvincialFarm: true,
    jurisdictionMode: 'provincial_farm',
  },
};

const SAMPLE_COLLECTION: FeatureCollection<Geometry, ProvincialFarmFeatureProperties> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 1,
      geometry: { type: 'Point', coordinates: [19.44, -33.65] },
      properties: {
        PRCL_KEY: 'C08500000000012300001',
        FARM_NAME: 'HEX VALLEY ESTATE',
        PORTION_NO: '1/123',
        RD_name: 'WORCESTER',
        DISTRICT: 'Cape Winelands',
        MUNICNAME: 'Breede Valley',
        AREA_M2: 320_000,
      },
    },
  ],
};

let sharedDom: JSDOM;
let createRootFn: typeof import('react-dom/client').createRoot;
let activeRoot: Root | null = null;
let activeContainer: HTMLDivElement | null = null;

before(async () => {
  sharedDom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:3000/app/parcel/wcgp-W053C009000000000162000440',
  });
  const win = sharedDom.window;
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = win;
  g.document = win.document;
  g.Element = win.Element;
  g.EventTarget = win.EventTarget;
  g.HTMLElement = win.HTMLElement;
  g.HTMLInputElement = win.HTMLInputElement;
  g.HTMLFormElement = win.HTMLFormElement;
  g.SVGElement = win.SVGElement;
  g.Node = win.Node;
  g.Event = win.Event;
  g.MouseEvent = win.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const reactDomClient = await import('react-dom/client');
  createRootFn = reactDomClient.createRoot;
});

after(() => {
  sharedDom?.window.close();
});

function setReactInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    sharedDom.window.HTMLInputElement.prototype,
    'value'
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new sharedDom.window.Event('input', { bubbles: true }));
}

afterEach(async () => {
  setProvincialFarmSeedLoaderForTest(null);
  if (activeRoot) {
    await act(async () => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  activeContainer?.remove();
  activeContainer = null;
});

describe('ProvincialFarmComplianceCard farm search resilience', () => {
  it('shows inline error alert on loadSeedCollection rejection and recovers when clicking Retry Search', async () => {
    let shouldFail = true;
    setProvincialFarmSeedLoaderForTest(async () => {
      if (shouldFail) {
        throw new Error('Failed to fetch dynamically imported module');
      }
      return SAMPLE_COLLECTION;
    });

    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRootFn(activeContainer);

    await act(async () => {
      activeRoot!.render(
        React.createElement(ProvincialFarmComplianceCard, {
          parcel: SAMPLE_PARCEL,
          onSelectFarm: () => {},
        })
      );
    });

    const input = activeContainer.querySelector('#provincial-farm-search') as HTMLInputElement;
    const form = input.closest('form') as HTMLFormElement;
    assert.ok(input && form, 'Search input and form must render');

    await act(async () => {
      setReactInputValue(input, 'HEX VALLEY');
    });

    await act(async () => {
      form.dispatchEvent(new sharedDom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    const errorBanner = activeContainer.querySelector('[data-testid="provincial-farm-search-error"]');
    assert.ok(errorBanner, 'Inline error alert must appear when loadSeedCollection rejects');
    assert.equal(errorBanner.getAttribute('role'), 'alert');
    assert.ok(
      errorBanner.textContent?.includes('Unable to load the Western Cape farm directory'),
      'Error alert must show plain user-facing error copy'
    );

    const retryButton = Array.from(errorBanner.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Retry Search')
    );
    assert.ok(retryButton, 'Retry Search button must be rendered inside error alert');

    // Recover loader and click retry
    shouldFail = false;
    await act(async () => {
      retryButton.click();
    });

    assert.equal(
      activeContainer.querySelector('[data-testid="provincial-farm-search-error"]'),
      null,
      'Error alert must clear after successful retry'
    );
    assert.ok(
      activeContainer.textContent?.includes('HEX VALLEY ESTATE'),
      'Matching farm result must render after retry succeeds'
    );
  });

  it('displays a clear zero-results notice when no farms match the search query', async () => {
    setProvincialFarmSeedLoaderForTest(async () => SAMPLE_COLLECTION);

    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRootFn(activeContainer);

    await act(async () => {
      activeRoot!.render(
        React.createElement(ProvincialFarmComplianceCard, {
          parcel: SAMPLE_PARCEL,
          onSelectFarm: () => {},
        })
      );
    });

    const input = activeContainer.querySelector('#provincial-farm-search') as HTMLInputElement;
    const form = input.closest('form') as HTMLFormElement;

    await act(async () => {
      setReactInputValue(input, 'NONEXISTENT_FARM_XYZ');
    });

    await act(async () => {
      form.dispatchEvent(new sharedDom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    const emptyNotice = activeContainer.querySelector('[data-testid="provincial-farm-search-empty"]');
    assert.ok(emptyNotice, 'Zero-results notice must render when no farms match');
    assert.equal(emptyNotice.getAttribute('role'), 'status');
    assert.ok(
      emptyNotice.textContent?.includes('NONEXISTENT_FARM_XYZ'),
      'Zero-results notice should reference the searched term'
    );
  });
});
