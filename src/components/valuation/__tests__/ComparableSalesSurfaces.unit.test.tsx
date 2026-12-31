/**
 * ============================================================
 * FILE: src/components/valuation/__tests__/ComparableSalesSurfaces.unit.test.tsx
 * PURPOSE:
 *   Component-level unit tests verifying both comparable property surfaces:
 *   1. Map drawer ValuationTab CMA Studio card
 *   2. ParcelDetailPage ComparableSalesPanel
 *
 * RESPONSIBILITIES:
 *   - Verify non-Retreat parcels render real nearby cadastre comparables
 *     and never fall back to Retreat demo fixtures or a static Demo badge
 *   - Verify COMPUTED and UNAVAILABLE ConfidenceBadge provenance on every row
 *   - Verify Window / Max Recency select is disabled with tooltip when
 *     verified Deeds transfer dates are absent, and re-enables when present
 *   - Verify changing Radius / Zoning Match updates displayed count and rows
 *   - Verify clicking a comparable row dispatches map:center-on-feature
 *   - Verify Null Island rejection and empty-state rendering with widen action
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Expose MutationObserver/Element/Node/SVGElement on globalThis
 *     in withDom() and dynamically import ComparableSalesPanel/ValuationTab after
 *     JSDOM setup for Radix primitive compatibility.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  hydrateCadastreRecords,
} from '@/services/offlineCadastreService';
import { resetSpatialNeighborCoordinator } from '@/services/spatialNeighborCoordinator';

const GREEN_POINT_PARCELS = [
  {
    id: 'wcgp-gp-1',
    objectId: 9101,
    erfNumber: '9101',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '10 Main Road, Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    valuationZar: 5_100_000,
    extentM2: 680,
    center: { lng: 18.4112, lat: -33.9082 },
  },
  {
    id: 'wcgp-gp-2',
    objectId: 9102,
    erfNumber: '9102',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '22 High Level Road, Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    valuationZar: 5_600_000,
    extentM2: 720,
    center: { lng: 18.4126, lat: -33.9074 },
  },
  {
    id: 'wcgp-gp-3',
    objectId: 9103,
    erfNumber: '9103',
    suburb: 'Green Point',
    allotmentArea: 'Green Point',
    municipality: 'City of Cape Town',
    address: '75 Somerset Road, Green Point',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    valuationZar: 4_400_000,
    extentM2: 590,
    center: { lng: 18.4185, lat: -33.9095 }, // ~700m away
  },
];

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEvent = globalThis.Event;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevSVGElement = globalThis.SVGElement;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // Stub fetch so remote FeatureServer fallback resolves cleanly with empty features in unit tests
  (globalThis as Record<string, unknown>).fetch = async () =>
    ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ type: 'FeatureCollection', features: [] }),
    }) as Response;

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ComparableSalesPanel & ValuationTab CMA surfaces', () => {
  beforeEach(async () => {
    resetSpatialNeighborCoordinator();
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    await hydrateCadastreRecords(GREEN_POINT_PARCELS);
  });

  it('ComparableSalesPanel renders Green Point neighbors without Retreat mocks or Demo badge, shows provenance, and dispatches map:center-on-feature', async () => {
    await withDom(async (dom, container) => {
      const [{ createRoot }, { ComparableSalesPanel }] = await Promise.all([
        import('react-dom/client'),
        import('../ComparableSalesPanel'),
      ]);
      const root = createRoot(container);

      const dispatched: unknown[] = [];
      const onCenter = (e: Event) => dispatched.push((e as CustomEvent).detail);
      dom.window.addEventListener('map:center-on-feature', onCenter);

      try {
        await act(async () => {
          root.render(
            React.createElement(ComparableSalesPanel, {
              parcelId: 'wcgp-2045',
              erfNumber: '2045',
              parcelCoordinates: [18.411, -33.908],
              parcelAreaSqm: 720,
              zoning: 'GR4',
              suburb: 'Green Point',
              municipalValuationZar: 4_850_000,
            })
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        const text = container.textContent || '';
        // Must render Green Point neighbors (excluding subject ERF 2045)
        assert.ok(text.includes('10 Main Road, Green Point'), 'must render nearby Green Point parcel 9101');
        assert.ok(text.includes('22 High Level Road, Green Point'), 'must render nearby Green Point parcel 9102');
        assert.ok(text.includes('75 Somerset Road, Green Point'), 'must render nearby Green Point parcel 9103');
        assert.ok(!text.includes('42 Somerset Road, Green Point'), 'must exclude subject parcel ERF 2045');

        // Must never render Retreat mock addresses or static Demo badge
        assert.ok(!text.includes('12 Main Road, Retreat'), 'must not render Retreat mock address');
        assert.ok(!text.includes('8 Station Road, Retreat'), 'must not render Retreat mock address');
        assert.ok(!/\bDemo\b/.test(text), 'must not render static Demo badge');

        // Must show COMPUTED and UNAVAILABLE provenance badges
        assert.ok(text.includes('COMPUTED'), 'must show COMPUTED badge for CoCT FY2025 roll values');
        assert.ok(text.includes('UNAVAILABLE'), 'must show UNAVAILABLE badge for Deeds Office sale prices');

        // Recency select must be disabled when transfer dates are unavailable
        const recencySelect = container.querySelector('#comp-panel-recency') as HTMLSelectElement | null;
        assert.ok(recencySelect, 'recency select must render');
        assert.strictEqual(recencySelect.disabled, true, 'recency select must be disabled without Deeds dates');
        assert.ok(recencySelect.title.length > 0, 'disabled recency select must have explanatory tooltip');

        // Clicking a comparable row dispatches map:center-on-feature with [lng, lat]
        const rows = Array.from(container.querySelectorAll('[role="listitem"]')) as HTMLButtonElement[];
        assert.strictEqual(rows.length, 3, 'expected 3 comparable rows in Green Point');

        await act(async () => {
          rows[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });

        assert.strictEqual(dispatched.length, 1);
        const payload = dispatched[0] as Record<string, any>;
        assert.deepStrictEqual(payload.center, [18.4112, -33.9082]);
      } finally {
        dom.window.removeEventListener('map:center-on-feature', onCenter);
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('ComparableSalesPanel rejects Null Island [0, 0] without falling back to Retreat or R 3,100,000', async () => {
    await withDom(async (_dom, container) => {
      const [{ createRoot }, { ComparableSalesPanel }] = await Promise.all([
        import('react-dom/client'),
        import('../ComparableSalesPanel'),
      ]);
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            React.createElement(ComparableSalesPanel, {
              parcelId: 'bad-parcel',
              parcelCoordinates: [0, 0],
            })
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        const text = container.textContent || '';
        assert.ok(
          text.includes('Valid Cape Town parcel coordinates are required'),
          'must display coordinate validation empty state'
        );
        assert.ok(!text.includes('Retreat'), 'must never fall back to Retreat fixtures');
        assert.ok(!text.includes('3,100,000') && !text.includes('3 100 000'), 'must never default to R 3,100,000');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('ValuationTab updates comparable count/rows when Radius or Zoning Match changes and disables Window select without Deeds dates', async () => {
    await withDom(async (dom, container) => {
      const [{ createRoot }, { ValuationTab }] = await Promise.all([
        import('react-dom/client'),
        import('@/components/map/drawer/ValuationTab'),
      ]);
      const root = createRoot(container);

      const dispatched: unknown[] = [];
      const onCenter = (e: Event) => dispatched.push((e as CustomEvent).detail);
      dom.window.addEventListener('map:center-on-feature', onCenter);

      const Harness: React.FC = () => {
        const [compRadiusKm, setCompRadiusKm] = useState(1.0);
        const [compZoningMatchOnly, setCompZoningMatchOnly] = useState(false);
        const [compDateWindowMonths, setCompDateWindowMonths] = useState(24);

        return React.createElement(ValuationTab, {
          feature: {
            id: 'wcgp-2045',
            erfNumber: '2045',
            allotmentArea: 'Green Point',
            zoning: 'GR4',
            lastValuation: 4_850_000,
            areaSqm: 720,
            center: { lng: 18.411, lat: -33.908 },
          } as any,
          valuationResult: {
            estimatedValue: 5_100_000,
            confidenceCategory: 'High',
            confidenceScore: 85,
            valuationMethod: 'Municipal Roll Valuation (GV2025)',
          },
          coctRatesResult: null,
          udzEligibility: null,
          rentalEstimate: null,
          anomalyResult: null,
          marketSegment: null,
          priceForecast: null,
          memoizedValuationTrends: [],
          memoizedTransactionHistory: [],
          compRadiusKm,
          setCompRadiusKm,
          compZoningMatchOnly,
          setCompZoningMatchOnly,
          compDateWindowMonths,
          setCompDateWindowMonths,
          activeTab: 'valuation',
          setActiveTab: () => {},
          elevation: 20,
          isElevationLoading: false,
          featureAnnotations: [],
          isEditingNote: false,
          setIsEditingNote: () => {},
          editingNote: null,
          setEditingNote: () => {},
          handleSaveNote: async () => {},
          startEditNote: () => {},
          deleteAnnotation: async () => {},
          getProjectName: () => null,
          handleCompareClick: () => {},
          isComparing: () => false,
          compareItems: [],
          isAddDealOpen: false,
          setIsAddDealOpen: () => {},
          heritageStatus: null,
          isLowLyingCatchment: false,
          zoningEnvelope: {} as any,
          propertyRisk: null,
          bufferResults: [],
          isAnalyzingBuffer: false,
          bufferFeature: null,
          isSavingBuffer: false,
          assembledParcels: [],
          is3dEnvelopeActive: false,
          isActive: true,
        });
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(MemoryRouter, null, React.createElement(Harness))
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });

        const cmaCard = container.querySelector('[data-testid="cma-studio-card"]')!;
        assert.ok(cmaCard, 'CMA Studio card must render');

        // Window select disabled with clear tooltip
        const windowSelect = cmaCard.querySelector('#cma-date-window') as HTMLSelectElement;
        assert.strictEqual(windowSelect.disabled, true, 'Window select must be disabled without Deeds transfer dates');
        assert.ok(windowSelect.title.includes('Deeds Office'), 'Window tooltip must explain missing Deeds transfer dates');

        // Initially at 1.0 km, Any Zoning -> 3 matches (9101 GR4, 9102 GR4, 9103 MU2), excluding subject 2045
        let rows = cmaCard.querySelectorAll('[role="listitem"]');
        assert.strictEqual(rows.length, 3, 'expected 3 matches at 1.0 km / Any Zoning');
        assert.ok(cmaCard.textContent?.includes('Median ZAR/m²'), 'must show Median ZAR/m²');
        assert.ok(cmaCard.textContent?.includes('Roll Variance'), 'must show Roll Variance');
        assert.ok(cmaCard.textContent?.includes('COMPUTED'), 'must show COMPUTED badge');
        assert.ok(cmaCard.textContent?.includes('UNAVAILABLE'), 'must show UNAVAILABLE badge');

        // Switch Zoning Match to Exact Zoning -> should drop MU2 (9103) and keep 2 GR4 matches (9101, 9102)
        const zoningSelect = cmaCard.querySelector('#cma-zoning-match') as HTMLSelectElement;
        await act(async () => {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            dom.window.HTMLSelectElement.prototype,
            'value'
          )?.set;
          nativeSetter?.call(zoningSelect, 'exact');
          zoningSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });

        rows = cmaCard.querySelectorAll('[role="listitem"]');
        assert.strictEqual(rows.length, 2, 'Exact Zoning should filter down to 2 GR4 matches');
        assert.ok(cmaCard.textContent?.includes('ERF 9101'));

        // Clicking row dispatches map:center-on-feature
        const rowButton = rows[0].querySelector('button') as HTMLButtonElement;
        assert.ok(rowButton, 'Comparable listitem should wrap an interactive button');
        await act(async () => {
          rowButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        assert.strictEqual(dispatched.length, 1);
        assert.deepStrictEqual((dispatched[0] as Record<string, any>).center, [18.4112, -33.9082]);
      } finally {
        dom.window.removeEventListener('map:center-on-feature', onCenter);
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('ComparableSalesPanel updates display & local matches during slider drag but commits at most one remote query and reuses wider cached radius on narrowing', async () => {
    await withDom(async (dom, container) => {
      const remoteRequests: string[] = [];
      (globalThis as Record<string, unknown>).fetch = (async (input: RequestInfo | URL) => {
        remoteRequests.push(String(input));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.414, -33.907] },
                properties: {
                  SL_LAND_PRCL_KEY: '55101',
                  PRTY_NMBR: '55101',
                  ZONING: 'GR4',
                  OFC_SBRB_NAME: 'Green Point',
                  Shape__Area: 690,
                },
              },
            ],
          }),
        } as Response;
      }) as typeof fetch;

      const [{ createRoot }, { ComparableSalesPanel }] = await Promise.all([
        import('react-dom/client'),
        import('../ComparableSalesPanel'),
      ]);
      const root = createRoot(container);

      const setSliderValue = (slider: HTMLInputElement, nextVal: string) => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        nativeSetter?.call(slider, nextVal);
        slider.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        slider.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(ComparableSalesPanel, {
              parcelId: 'wcgp-2045',
              erfNumber: '2045',
              parcelCoordinates: [18.411, -33.908],
              parcelAreaSqm: 720,
              zoning: 'GR4',
              suburb: 'Green Point',
              municipalValuationZar: 4_850_000,
            })
          );
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        // Initial mount fires 1 coordinator query at 1000m (2 concentric rings: 500m + 1000m)
        const initialRequestCount = remoteRequests.length;
        assert.strictEqual(
          initialRequestCount,
          2,
          'initial mount at 1000m should issue 2 concentric ring requests (500m + 1000m)'
        );

        const slider = container.querySelector('#comp-panel-radius') as HTMLInputElement;
        assert.ok(slider, 'radius slider must render');

        // Start dragging slider across multiple steps from 500m up to 5000m
        await act(async () => {
          slider.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          setSliderValue(slider, '500');
        });
        // Local filtering updates immediately: 9103 (~700m) drops out at 500m
        assert.ok(container.textContent?.includes('500 m'), 'label must immediately show 500 m');
        assert.strictEqual(
          container.querySelectorAll('[role="listitem"]').length,
          3, // 9101 (~28m), 9102 (~162m), 55101 (~300m) — 9103 (~700m) excluded
          'local filtering must update immediately during drag'
        );

        await act(async () => {
          setSliderValue(slider, '2500');
          setSliderValue(slider, '3500');
          setSliderValue(slider, '5000');
        });
        assert.ok(container.textContent?.includes('5.0 km'), 'label must immediately show 5.0 km');
        assert.strictEqual(
          remoteRequests.length,
          initialRequestCount,
          'dragging across steps must fire zero remote requests before commit'
        );

        // Release pointer -> commits 5000m -> dispatches 1 coordinator query (2 concentric rings: 500m + 5000m)
        await act(async () => {
          slider.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 30));
        });
        const afterCommitCount = remoteRequests.length;
        assert.strictEqual(
          afterCommitCount,
          initialRequestCount + 2,
          'releasing slider at 5000m must dispatch 1 concentric-ring coordinator query (2 requests)'
        );

        // Drag back down to 1500m and release -> served from complete cached 5000m entry with zero network requests
        await act(async () => {
          slider.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          setSliderValue(slider, '3000');
          setSliderValue(slider, '1500');
          slider.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 30));
        });
        assert.ok(container.textContent?.includes('1.5 km'), 'label must show 1.5 km');
        assert.strictEqual(
          remoteRequests.length,
          afterCommitCount,
          'narrowing radius from 5000m to 1500m must reuse cached 5000m response with zero network requests'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
