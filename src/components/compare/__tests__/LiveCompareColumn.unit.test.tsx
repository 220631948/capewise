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

  it('renders an error notice and Retry button when hydration fails and invokes onRetry(id) on click', async () => {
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
    const { normalizeParcelToDossierEntry } = await import('@/services/comparisonDossierService');
    const failedEntry = normalizeParcelToDossierEntry(
      baseItem,
      null,
      'error',
      'Municipal ArcGIS endpoint timed out.'
    );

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
              onRetry: (id: string) => retriedIds.push(id),
            })
          )
        );
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'must render an accessible alert banner on hydration error');
      assert.ok(
        alertEl!.textContent?.includes('Municipal ArcGIS endpoint timed out.'),
        'must surface the hydrationError message'
      );

      const retryButton = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((btn) => btn.textContent?.includes('Retry'));
      assert.ok(retryButton, 'must render a Retry button when onRetry is provided');

      await act(async () => {
        retryButton!.click();
      });

      assert.deepStrictEqual(retriedIds, ['cct-555']);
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

  it('renders LIVE AREA badge, GV2025 suburb valuation metrics, and verified provenance for hydrated area items', async () => {
    const { normalizeParcelToDossierEntry } = await import('@/services/comparisonDossierService');
    const areaItem: CompareItem = {
      id: 'camps-bay-ext-2',
      type: 'area',
      title: 'CAMPS BAY EXT 2',
      projectId: null,
    };
    const areaEntry = normalizeParcelToDossierEntry(
      areaItem,
      {
        suburb: 'CAMPS BAY EXT 2',
        municipality: 'City of Cape Town',
        medianValueZar: 14_500_000,
        zarPerSqm: 52_000,
        propertyCount: 420,
        valueChangePct: 11.4,
        provenanceBadge: 'GV2025',
        provenance: {
          sourceId: 'coct-valuations-suburbs-gv2025',
          sourceName: 'City of Cape Town Open Data Portal — GV2025',
          retrievalTimestamp: '2026-12-27T10:00:00.000Z',
          verificationStatus: 'verified-source-record',
        },
      },
      'hydrated',
      null
    );

    const text = await renderToHtml(
      React.createElement(LiveCompareColumn, {
        item: areaItem,
        entry: areaEntry,
        getIcon: mockIcon,
        getProjectName: mockProjectName,
        onRemove: noopRemove,
      })
    );

    assert.ok(text.includes('LIVE AREA'), 'must render LIVE AREA badge');
    assert.ok(text.includes('CAMPS BAY EXT 2'), 'must render full multi-word area title');
    assert.ok(text.includes('City of Cape Town'), 'must render municipality');
    assert.ok(text.includes('Median Valuation (GV2025)'), 'must render suburb median valuation label');
    assert.ok(text.includes('Median Rate per m²'), 'must render ZAR per sqm metric');
    assert.ok(text.includes('Rated Properties (GV2025)'), 'must render rated property count');
    assert.ok(text.includes('+11.4%'), 'must render valuation roll change');
    assert.ok(text.includes('verified-source-record'), 'must render verified provenance');
    assert.ok(!text.includes('Pending live municipal lookup'), 'must not render unverified provenance fallback');
    assert.ok(!text.includes('Awaiting live municipal verification'), 'must not render unverified purpose copy');
  });

  it('renders pre-hydrated area CompareItem.data directly without unverified fallbacks', async () => {
    const areaItem: CompareItem = {
      id: 'camps-bay-ext-2',
      type: 'area',
      title: 'CAMPS BAY EXT 2',
      projectId: null,
      data: {
        suburb: 'CAMPS BAY EXT 2',
        municipality: 'City of Cape Town',
        valuationZar: 14_250_000,
        zarPerSqm: 28_500,
        propertyCount: 312,
        valueChangePct: 12.4,
        provenance: {
          sourceId: 'coct-valuations-suburbs-gv2025',
          sourceName:
            'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
          retrievalTimestamp: '2026-12-27T08:00:00.000Z',
          verificationStatus: 'verified-source-record',
        },
      },
    };

    const text = await renderToHtml(
      React.createElement(LiveCompareColumn, {
        item: areaItem,
        isLoading: false,
        getIcon: mockIcon,
        getProjectName: mockProjectName,
        onRemove: noopRemove,
      })
    );

    assert.ok(text.includes('LIVE AREA'), 'must mark hydrated area as LIVE AREA');
    assert.ok(text.includes('CAMPS BAY EXT 2'), 'must render clean suburb title and context');
    assert.ok(text.includes('City of Cape Town'), 'must render municipality');
    assert.ok(text.includes('Median Valuation (GV2025)'), 'must label area valuation as median');
    assert.ok(text.includes('14') && text.includes('250') && text.includes('000'), 'must render median valuation');
    assert.ok(text.includes('Median Rate per m²'), 'must render ZAR per sqm metric');
    assert.ok(text.includes('+12.4%'), 'must render valuation roll change');
    assert.ok(text.includes('Rated Properties (GV2025)') && text.includes('312'), 'must render rated property count');
    assert.ok(text.includes('GV2025'), 'must render GV2025 provenance source');
    assert.ok(text.includes('verified-source-record'), 'must render verified provenance status');
    assert.ok(!text.includes('Pending live municipal lookup'), 'must not render unverified provenance fallback');
    assert.ok(!text.includes('Awaiting live municipal verification'), 'must not render unverified purpose copy');
  });
});
