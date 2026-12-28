/**
 * ============================================================
 * FILE: src/components/map/__tests__/SiteAssemblyStudio.export.unit.test.tsx
 * PURPOSE:
 *   Component regression tests for SiteAssemblyStudio verifying that
 *   PDF Dossier triggers a real pdf-lib Blob download (not a stub toast),
 *   Export CSV downloads a formatted CSV Blob, and GeoJSON export stays intact.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AssembledParcel } from '@/types/siteAssembly';

const SAMPLE_PARCELS: AssembledParcel[] = [
  {
    id: 'erf-501',
    erfNumber: '501',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 750,
    currentZoning: 'GR2',
    currentValuationZar: 8_500_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.385, -33.917],
            [18.386, -33.917],
            [18.386, -33.918],
            [18.385, -33.918],
            [18.385, -33.917],
          ],
        ],
      },
    },
  },
  {
    id: 'erf-502',
    erfNumber: '502',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 650,
    currentZoning: 'GR2',
    currentValuationZar: 7_200_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.386, -33.917],
            [18.387, -33.917],
            [18.387, -33.918],
            [18.386, -33.918],
            [18.386, -33.917],
          ],
        ],
      },
    },
  },
];

describe('SiteAssemblyStudio Export Flows', () => {
  it('triggers real PDF and CSV Blob downloads from the studio footer action bar', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      SVGElement: g.SVGElement,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      EventTarget: g.EventTarget,
      NodeFilter: g.NodeFilter,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.SVGElement = dom.window.SVGElement;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.EventTarget = dom.window.EventTarget;
    g.NodeFilter = dom.window.NodeFilter;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const downloads: Array<{ filename: string; type: string; size: number }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let lastBlob: Blob | null = null;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) {
        lastBlob = obj;
      }
      return 'blob:capewise-test-url';
    };
    URL.revokeObjectURL = () => {};

    const origClick = dom.window.HTMLAnchorElement.prototype.click;
    dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
      downloads.push({
        filename: this.getAttribute('download') || '',
        type: lastBlob?.type || '',
        size: lastBlob?.size || 0,
      });
    };

    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: SAMPLE_PARCELS,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
          })
        );
      });

      const findBtn = (label: string) =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes(label)
        );

      const csvBtn = findBtn('Export CSV');
      const pdfBtn = findBtn('PDF Dossier');
      const geoBtn = findBtn('Export GeoJSON');

      assert.ok(geoBtn, 'Export GeoJSON button must remain rendered');
      assert.ok(csvBtn, 'Export CSV button must be rendered');
      assert.ok(pdfBtn, 'PDF Dossier button must be rendered');

      await act(async () => {
        csvBtn.click();
      });

      const csvDownload = downloads.find((d) => d.filename.endsWith('.csv'));
      assert.ok(csvDownload, 'Export CSV must trigger a .csv Blob download');
      assert.ok(csvDownload.size > 100, 'Exported CSV must be non-empty');

      await act(async () => {
        pdfBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
      });

      const pdfDownload = downloads.find((d) => d.filename.endsWith('.pdf'));
      assert.ok(pdfDownload, 'PDF Dossier must trigger a real .pdf Blob download');
      assert.strictEqual(pdfDownload.type, 'application/pdf');
      assert.ok(pdfDownload.size > 800, 'Exported assembly PDF must be non-empty');
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    }
  });

  it('renders blended baseline, non-contiguous warning banner, and live proforma recalculation', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      SVGElement: g.SVGElement,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      EventTarget: g.EventTarget,
      NodeFilter: g.NodeFilter,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.SVGElement = dom.window.SVGElement;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.EventTarget = dom.window.EventTarget;
    g.NodeFilter = dom.window.NodeFilter;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const mixedNonContiguousParcels: AssembledParcel[] = [
      {
        ...SAMPLE_PARCELS[0],
        areaSqm: 500,
        currentZoning: 'SR1',
        currentValuationZar: 2_500_000,
      },
      {
        ...SAMPLE_PARCELS[1],
        areaSqm: 500,
        currentZoning: 'GB1',
        currentValuationZar: 4_500_000,
        geometry: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.45, -33.95],
                [18.46, -33.95],
                [18.46, -33.96],
                [18.45, -33.96],
                [18.45, -33.95],
              ],
            ],
          },
        },
      },
    ];

    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: mixedNonContiguousParcels,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
          }),
        );
      });

      const text = container.textContent || '';
      assert.ok(text.includes('Blended (FAR 1.25)'), 'Must render blended As-Is FAR for mixed-zone parcels');
      assert.ok(text.includes('1,250 m² GLA'), 'Must render blended As-Is GLA equal to sum of individual parcel GLAs');

      const alertBanner = container.querySelector('[role="alert"]');
      assert.ok(alertBanner, 'Must render visible non-contiguous warning banner');
      assert.ok(
        (alertBanner.textContent || '').includes('Non-Contiguous Parcel Selection'),
        'Warning banner must advise about non-contiguous erven',
      );

      const initialNetProfit = container.querySelector('[data-testid="proforma-net-profit"]')?.textContent;
      const initialTotalCost = container.querySelector('[data-testid="proforma-total-cost"]')?.textContent;
      assert.ok(initialNetProfit && initialTotalCost, 'Proforma metrics must be rendered');

      const landInput = container.querySelector('#proforma-land-cost') as HTMLInputElement | null;
      assert.ok(landInput, 'Land acquisition cost input must be rendered');
      assert.strictEqual(landInput.value, '7000000', 'Land cost must default to sum of parcel valuations');

      const nativeSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        nativeSetter?.call(landInput, '12000000');
        landInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        landInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      const updatedNetProfit = container.querySelector('[data-testid="proforma-net-profit"]')?.textContent;
      const updatedTotalCost = container.querySelector('[data-testid="proforma-total-cost"]')?.textContent;
      assert.notStrictEqual(
        updatedTotalCost,
        initialTotalCost,
        'Changing land cost must immediately recalculate total development cost',
      );
      assert.notStrictEqual(
        updatedNetProfit,
        initialNetProfit,
        'Changing land cost must immediately recalculate net profit',
      );

      assert.ok(
        text.includes('PROFORMA ADVISORY'),
        'Must display statutory advisory disclaimer on proforma outputs',
      );
      assert.ok(
        text.includes('Sign in to save'),
        'Guest user must see sign-in guidance for saving scenarios',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
