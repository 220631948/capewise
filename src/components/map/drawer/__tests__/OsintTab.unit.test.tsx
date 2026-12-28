/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/OsintTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for OsintTab verifying safe rendering across Point, LineString,
 *   Polygon, MultiPolygon, and null geometries, structured `_osint` provenance
 *   rendering, `_osint` exclusion from raw metadata, and analyst action wiring
 *   (location verification, parcel notes routing, and lazy PDF export).
 *
 * RESPONSIBILITIES:
 *   - Verify zero crashes across all GeoJSON geometry types and null geometry
 *   - Verify `_osint` provenance fields render cleanly and never leak into Raw Metadata
 *   - Verify Correct Location, Add Investigation Note, and Export PDF Report callbacks
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite executed via tsx --test with JSDOM.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { PropertyPDFData } from '@/utils/pdfGenerator';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLElement;
  return {
    dom,
    container,
    cleanup: () => {
      Object.assign(g, prev);
      dom.window.close();
    },
  };
}

let activeEnv: DomEnv | null = null;
afterEach(() => {
  activeEnv?.cleanup();
  activeEnv = null;
});

describe('OsintTab', () => {
  it('renders structured _osint provenance, excludes _osint from raw metadata, and handles all geometry types safely', async () => {
    activeEnv = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintTab } = await import('../OsintTab');

    const geometries = [
      { type: 'Point', coordinates: [18.4241, -33.9249] },
      { type: 'LineString', coordinates: [[18.41, -33.92], [18.43, -33.93]] },
      {
        type: 'Polygon',
        coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.93], [18.42, -33.92]]],
      },
      {
        type: 'MultiPolygon',
        coordinates: [[[[18.45, -33.95], [18.46, -33.95], [18.46, -33.96], [18.45, -33.96], [18.45, -33.95]]]],
      },
      null,
    ];

    const root = createRoot(activeEnv.container);
    const provenanceJson = JSON.stringify({
      sourceId: 'coct_facilities',
      sourceName: 'CoCT Public Facilities',
      sourceType: 'authoritative public',
      verificationStatus: 'verified-source-record',
      recordId: '777',
      verificationNotes: 'Fetched directly from City of Cape Town open data.',
    });

    for (const geometry of geometries) {
      await act(async () => {
        root.render(
          React.createElement(OsintTab, {
            layerId: 'layer-coct_facilities',
            feature: {
              id: '777',
              geometry,
              properties: {
                OBJECTID: 777,
                NAME: 'Green Point Clinic',
                SUBURB: 'Green Point',
                _osint: provenanceJson,
              },
            },
            parcelId: 'erf-777',
            onInitiateLocationCorrection: () => {},
            onOpenNotes: () => {},
          }),
        );
      });

      const provenanceSection = activeEnv.container.querySelector('[data-testid="osint-provenance-section"]');
      assert.ok(provenanceSection, 'Expected provenance section to render');
      assert.ok(provenanceSection.textContent?.includes('CoCT Public Facilities'));
      assert.ok(provenanceSection.textContent?.includes('777'));

      const rawSection = activeEnv.container.querySelector('[data-testid="osint-raw-metadata"]');
      assert.ok(rawSection, 'Expected raw metadata section to render');
      assert.ok(rawSection.textContent?.includes('Green Point Clinic'));
      assert.strictEqual(rawSection.textContent?.includes('_osint'), false);
      assert.strictEqual(rawSection.textContent?.includes('coct_facilities'), false);
    }

    await act(async () => {
      root.unmount();
    });
  });

  it('wires Correct Location, Add Investigation Note, and lazy Export PDF Report actions', async () => {
    activeEnv = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintTab } = await import('../OsintTab');

    let verifyClicked = 0;
    let notesClicked = 0;
    let capturedPdf: PropertyPDFData | null = null;

    const root = createRoot(activeEnv.container);
    await act(async () => {
      root.render(
        React.createElement(OsintTab, {
          layerId: 'layer-coct_clinics',
          feature: {
            id: '505',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: {
              OBJECTID: 505,
              ERF_NO: '1029',
              SUBURB: 'Sea Point',
              ZONING: 'GR4',
            },
          },
          parcelId: 'parcel-505',
          onInitiateLocationCorrection: () => {
            verifyClicked += 1;
          },
          onOpenNotes: () => {
            notesClicked += 1;
          },
          onGeneratePdf: async (payload) => {
            capturedPdf = payload;
          },
        }),
      );
    });

    const buttons = Array.from(activeEnv.container.querySelectorAll('button'));
    const correctBtn = buttons.find((b) => b.textContent?.includes('Correct Location'));
    const noteBtn = buttons.find((b) => b.textContent?.includes('Add Investigation Note'));
    const pdfBtn = buttons.find((b) => b.textContent?.includes('Export PDF Report'));

    assert.ok(correctBtn && !correctBtn.disabled, 'Expected Correct Location button to be enabled for Point with ID');
    assert.ok(noteBtn && !noteBtn.disabled, 'Expected Add Investigation Note button to be enabled for parcel-backed record');
    assert.ok(pdfBtn && !pdfBtn.disabled, 'Expected Export PDF Report button to be enabled with valid coordinates');

    await act(async () => {
      correctBtn.click();
      noteBtn.click();
      pdfBtn.click();
    });

    assert.strictEqual(verifyClicked, 1);
    assert.strictEqual(notesClicked, 1);
    assert.ok(capturedPdf);
    assert.strictEqual((capturedPdf as PropertyPDFData).erfNumber, '1029');
    assert.deepStrictEqual((capturedPdf as PropertyPDFData).lngLat, [18.4241, -33.9249]);

    await act(async () => {
      root.unmount();
    });
  });

  it('disables Add Investigation Note for non-parcel OSINT features and Correct Location for non-point geometries', async () => {
    activeEnv = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintTab } = await import('../OsintTab');

    const root = createRoot(activeEnv.container);
    await act(async () => {
      root.render(
        React.createElement(OsintTab, {
          layerId: 'layer-wetlands',
          feature: {
            id: 'poly-1',
            geometry: {
              type: 'Polygon',
              coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
            },
            properties: { NAME: 'Rietvlei' },
          },
          parcelId: null,
          onInitiateLocationCorrection: () => {},
        }),
      );
    });

    const buttons = Array.from(activeEnv.container.querySelectorAll('button'));
    const correctBtn = buttons.find((b) => b.textContent?.includes('Correct Location'));
    const noteBtn = buttons.find((b) => b.textContent?.includes('Add Investigation Note'));

    assert.ok(correctBtn?.disabled, 'Expected Correct Location disabled for Polygon');
    assert.ok(noteBtn?.disabled, 'Expected Add Investigation Note disabled without parcelId');

    await act(async () => {
      root.unmount();
    });
  });
});
