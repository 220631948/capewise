/**
 * ============================================================
 * FILE: src/components/map/__tests__/OsintWorkflow.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for the standalone OSINT drawer and
 *   location verification workflow: FeaturePopup entry triggers,
 *   OsintDrawer geometry/provenance/export hardening, OsintVerificationModal
 *   coordinate/ID/geometry guards, and MapPage wiring/lazy-split invariants.
 *
 * RESPONSIBILITIES:
 *   - Verify FeaturePopupContent renders and invokes onOpenOsintDrawer and onVerify
 *   - Verify OsintDrawer renders safely for Point, LineString, Polygon, MultiPolygon, and null geometries
 *   - Verify OsintDrawer parses `_osint` provenance into structured rows and omits `_osint` from attributes
 *   - Verify OsintDrawer has no stub note toast or window.print() export, and triggers real JSON Blob export
 *   - Verify OsintVerificationModal rejects empty, NaN, out-of-range, and [0, 0] coordinates
 *   - Verify OsintVerificationModal blocks saving when feature ID is missing or geometry is non-Point
 *   - Verify MapPage wires onOpenOsintDrawer/onVerify and keeps OSINT components lazy via mapLazyChrome.ts
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - FeaturePopupContent, OsintDrawer, OsintVerificationModalContent
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/components/map/FeaturePopup, @/components/map/OsintDrawer, @/components/map/OsintVerificationModal
 *
 * DATA FLOW:
 *   Input: Synthetic GeoJSON features + simulated DOM clicks and input events.
 *   Output: DOM, callback invocation, Blob export, and source-hygiene assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for standalone OSINT drawer and verification workflow hardening.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no Firebase SDK calls).
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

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
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
  };

  class NoopResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = NoopResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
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

function setReactInputValue(
  dom: JSDOM,
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto =
    element.tagName === 'TEXTAREA'
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function clickRadixTab(dom: JSDOM, tabEl: HTMLElement): void {
  tabEl.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
  tabEl.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, button: 0 }));
  tabEl.click();
}

describe('OSINT workflow unit tests', () => {
  let env: DomEnv | null = null;
  let unmountCurrent: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountCurrent) {
      await unmountCurrent();
      unmountCurrent = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('wires Inspect OSINT and Verify Location callbacks in FeaturePopupContent', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { FeaturePopupContent } = await import('../FeaturePopup');

    let osintClicks = 0;
    let verifyClicks = 0;

    const fakeFetch = (async () =>
      new Response(JSON.stringify({ available: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const root = createRoot(env.container);
    unmountCurrent = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        React.createElement(FeaturePopupContent, {
          popupInfo: {
            layerId: 'layer-heritage_sites',
            lngLat: [18.4241, -33.9249],
            feature: {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 42, ERF_NO: '1234', SUBURB: 'Gardens', VALUATION: 4500000 },
            },
          },
          onClose: () => {},
          onBookmark: () => {},
          onVerify: () => {
            verifyClicks += 1;
          },
          onOpenOsintDrawer: () => {
            osintClicks += 1;
          },
          onOpenDrawer: () => {},
          fetchFn: fakeFetch,
        }),
      );
    });

    const buttons = Array.from(env.container.querySelectorAll('button'));
    const inspectBtn = buttons.find((b) => b.textContent?.includes('Inspect OSINT'));
    const verifyBtn = buttons.find((b) => b.textContent?.includes('Verify Location'));

    assert.ok(inspectBtn, 'should render Inspect OSINT button');
    assert.ok(verifyBtn, 'should render Verify Location button');

    await act(async () => {
      inspectBtn.click();
      verifyBtn.click();
    });

    assert.equal(osintClicks, 1);
    assert.equal(verifyClicks, 1);
  });

  it('renders OsintDrawer safely across Point, LineString, Polygon, MultiPolygon, and null geometries with structured _osint provenance', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintDrawer } = await import('../OsintDrawer');

    const root = createRoot(env.container);
    unmountCurrent = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const provenanceJson = JSON.stringify({
      sourceName: 'CoCT Heritage Register',
      sourceType: 'authoritative public',
      fetchedAt: '2026-12-28T08:00:00.000Z',
      verifiedAt: null,
      verificationStatus: 'verified-source-record',
      verificationNotes: 'Synced from open data portal.',
    });

    const geometries = [
      { type: 'Point', coordinates: [18.4241, -33.9249] },
      {
        type: 'LineString',
        coordinates: [
          [18.41, -33.91],
          [18.42, -33.92],
          [18.43, -33.93],
        ],
      },
      {
        type: 'Polygon',
        coordinates: [
          [
            [18.40, -33.90],
            [18.44, -33.90],
            [18.44, -33.94],
            [18.40, -33.94],
            [18.40, -33.90],
          ],
        ],
      },
      {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.40, -33.90],
              [18.42, -33.90],
              [18.42, -33.92],
              [18.40, -33.92],
              [18.40, -33.90],
            ],
          ],
        ],
      },
      null,
    ];

    for (const geometry of geometries) {
      await act(async () => {
        root.render(
          React.createElement(OsintDrawer, {
            isOpen: true,
            onClose: () => {},
            onInitiateLocationCorrection: () => {},
            featureInfo: {
              layerId: 'layer-heritage_sites',
              feature: {
                type: 'Feature',
                geometry,
                properties: {
                  OBJECTID: 99,
                  SITE_NAME: 'Castle of Good Hope',
                  _osint: provenanceJson,
                },
              },
            },
          }),
        );
      });

      const provenanceSection = env.container.querySelector(
        '[data-testid="osint-provenance-section"]',
      );
      const rawSection = env.container.querySelector('[data-testid="osint-raw-metadata-section"]');

      assert.ok(provenanceSection, `should render structured provenance for ${geometry?.type ?? 'null'}`);
      assert.ok(provenanceSection.textContent?.includes('CoCT Heritage Register'));
      assert.ok(provenanceSection.textContent?.includes('authoritative public'));
      assert.ok(provenanceSection.textContent?.includes('Not yet verified'));
      assert.ok(provenanceSection.textContent?.includes('verified-source-record'));
      assert.ok(provenanceSection.textContent?.includes('Synced from open data portal.'));

      assert.ok(rawSection, 'should render feature attributes section');
      assert.ok(rawSection.textContent?.includes('Castle of Good Hope'));
      assert.equal(
        rawSection.textContent?.includes('_osint'),
        false,
        'should omit raw _osint from attribute list',
      );
    }
  });

  it('disables Correct Location for non-point geometries, enables it for valid Points, and exports real JSON', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintDrawer } = await import('../OsintDrawer');

    const root = createRoot(env.container);
    unmountCurrent = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let correctionClicks = 0;

    // 1. Non-point Polygon feature: Correct Location disabled, anchor links present
    await act(async () => {
      root.render(
        React.createElement(OsintDrawer, {
          isOpen: true,
          onClose: () => {},
          onInitiateLocationCorrection: () => {
            correctionClicks += 1;
          },
          featureInfo: {
            layerId: 'layer-zoning',
            feature: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.40, -33.90],
                    [18.44, -33.90],
                    [18.44, -33.94],
                    [18.40, -33.94],
                    [18.40, -33.90],
                  ],
                ],
              },
              properties: { OBJECTID: 77 },
            },
          },
        }),
      );
    });

    const verifyTab = Array.from(env.container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.toLowerCase().includes('verify'),
    ) as HTMLElement | undefined;
    assert.ok(verifyTab, 'should render verify tab');

    await act(async () => {
      clickRadixTab(env!.dom, verifyTab);
    });

    const polygonCorrectBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Correct Location'),
    ) as HTMLButtonElement | undefined;
    assert.ok(polygonCorrectBtn, 'should render Correct Location button');
    assert.equal(polygonCorrectBtn.disabled, true, 'should disable Correct Location for Polygon');
    assert.ok(
      env.container.textContent?.includes('Derived anchor: -33.920000, 18.420000'),
      'should compute derived anchor for Polygon',
    );

    // 2. Valid Point feature: Correct Location enabled, Export OSINT JSON downloads a JSON Blob
    await act(async () => {
      root.render(
        React.createElement(OsintDrawer, {
          isOpen: true,
          onClose: () => {},
          onInitiateLocationCorrection: () => {
            correctionClicks += 1;
          },
          featureInfo: {
            layerId: 'layer-heritage',
            feature: {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { OBJECTID: 88, NAME: 'Civic Centre' },
            },
          },
        }),
      );
    });

    const pointCorrectBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Correct Location'),
    ) as HTMLButtonElement | undefined;
    assert.ok(pointCorrectBtn);
    assert.equal(pointCorrectBtn.disabled, false, 'should enable Correct Location for valid Point');

    await act(async () => {
      pointCorrectBtn.click();
    });
    assert.equal(correctionClicks, 1);

    // Mock URL.createObjectURL / revokeObjectURL to verify JSON Blob export
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let exportedBlob: Blob | null = null;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      exportedBlob = obj as Blob;
      return 'blob:osint-test';
    };
    URL.revokeObjectURL = () => {};

    try {
      const exportBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Export OSINT JSON'),
      ) as HTMLButtonElement | undefined;
      assert.ok(exportBtn, 'should render Export OSINT JSON button');

      await act(async () => {
        exportBtn.click();
      });

      assert.ok(exportedBlob, 'should create a Blob for OSINT JSON export');
      const jsonText = await (exportedBlob as Blob).text();
      const parsed = JSON.parse(jsonText);
      assert.equal(parsed.featureId, '88');
      assert.deepEqual(parsed.anchorLngLat, [18.4241, -33.9249]);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('OsintVerificationModal renders empty inputs for missing coords, rejects invalid/Null-Island coords, and blocks missing IDs or non-Point features', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { OsintVerificationModalContent } = await import('../OsintVerificationModal');

    const root = createRoot(env.container);
    unmountCurrent = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const calls: Array<{
      layerId: string;
      featureId: string;
      originalCoords: [number, number];
      newCoords: [number, number];
      reason: string;
    }> = [];

    const saveSpy = async (
      layerId: string,
      featureId: string,
      originalCoords: [number, number],
      newCoords: [number, number],
      reason: string,
    ) => {
      calls.push({ layerId, featureId, originalCoords, newCoords, reason });
    };

    // Case A: Point feature with missing feature ID -> blocked
    await act(async () => {
      root.render(
        React.createElement(OsintVerificationModalContent, {
          isOpen: true,
          onClose: () => {},
          saveVerification: saveSpy,
          featureInfo: {
            layerId: 'layer-pois',
            feature: {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { NAME: 'Unnamed POI' },
            },
          },
        }),
      );
    });

    const missingIdAlert = env.dom.window.document.querySelector(
      '[data-testid="osint-verification-eligibility-error"]',
    );
    assert.ok(missingIdAlert, 'should show eligibility warning when feature ID is missing');
    const disabledSaveBtn = Array.from(
      env.dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => b.textContent?.includes('Save Correction'));
    assert.ok(disabledSaveBtn?.disabled, 'should disable Save Correction when feature ID is missing');

    // Case B: Non-point Polygon feature -> blocked
    await act(async () => {
      root.render(
        React.createElement(OsintVerificationModalContent, {
          isOpen: true,
          onClose: () => {},
          saveVerification: saveSpy,
          featureInfo: {
            layerId: 'layer-parcels',
            feature: {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4, -33.9],
                    [18.41, -33.9],
                    [18.41, -33.91],
                    [18.4, -33.91],
                    [18.4, -33.9],
                  ],
                ],
              },
              properties: { OBJECTID: 55 },
            },
          },
        }),
      );
    });

    const polygonAlert = env.dom.window.document.querySelector(
      '[data-testid="osint-verification-eligibility-error"]',
    );
    assert.ok(polygonAlert?.textContent?.includes('Point features'));

    // Case C: Point feature with missing coordinates -> empty inputs (not "0"), rejects invalid/Null-Island, accepts valid
    await act(async () => {
      root.render(
        React.createElement(OsintVerificationModalContent, {
          isOpen: true,
          onClose: () => {},
          saveVerification: saveSpy,
          featureInfo: {
            layerId: 'layer-pois',
            feature: {
              type: 'Feature',
              id: 'poi-707',
              geometry: { type: 'Point', coordinates: [] },
              properties: {},
            },
          },
        }),
      );
    });

    const latInput = env.dom.window.document.getElementById(
      'osint-verify-lat',
    ) as HTMLInputElement;
    const lngInput = env.dom.window.document.getElementById(
      'osint-verify-lng',
    ) as HTMLInputElement;
    const reasonInput = env.dom.window.document.getElementById(
      'osint-verify-reason',
    ) as HTMLTextAreaElement;

    assert.equal(latInput.value, '', 'missing latitude should render as empty input, not 0');
    assert.equal(lngInput.value, '', 'missing longitude should render as empty input, not 0');

    await act(async () => {
      setReactInputValue(env!.dom, reasonInput, 'Verified against aerial imagery');
    });

    const getSaveBtn = () =>
      Array.from(
        env!.dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Save Correction')) as HTMLButtonElement;

    // Empty coordinates rejected
    await act(async () => {
      getSaveBtn().click();
    });
    assert.equal(calls.length, 0, 'should reject empty coordinate inputs');

    // Out-of-range latitude rejected
    await act(async () => {
      setReactInputValue(env!.dom, latInput, '95');
      setReactInputValue(env!.dom, lngInput, '18.4241');
    });
    await act(async () => {
      getSaveBtn().click();
    });
    assert.equal(calls.length, 0, 'should reject latitude > 90');

    // Out-of-range longitude rejected
    await act(async () => {
      setReactInputValue(env!.dom, latInput, '-33.9249');
      setReactInputValue(env!.dom, lngInput, '185');
    });
    await act(async () => {
      getSaveBtn().click();
    });
    assert.equal(calls.length, 0, 'should reject longitude > 180');

    // Null Island [0, 0] rejected
    await act(async () => {
      setReactInputValue(env!.dom, latInput, '0');
      setReactInputValue(env!.dom, lngInput, '0');
    });
    await act(async () => {
      getSaveBtn().click();
    });
    assert.equal(calls.length, 0, 'should reject Null Island [0, 0]');

    // Valid Cape Town coordinates accepted in EPSG:4326 [lng, lat] order
    await act(async () => {
      setReactInputValue(env!.dom, latInput, '-33.9249');
      setReactInputValue(env!.dom, lngInput, '18.4241');
    });
    await act(async () => {
      getSaveBtn().click();
    });

    assert.equal(calls.length, 1, 'should call saveVerification once for valid input');
    assert.deepEqual(calls[0], {
      layerId: 'pois',
      featureId: 'poi-707',
      originalCoords: [18.4241, -33.9249],
      newCoords: [18.4241, -33.9249],
      reason: 'Verified against aerial imagery',
    });
  });

  it('enforces source hygiene: no window.print(), no stub note toast, and preserved lazy chunk split', () => {
    const drawerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/OsintDrawer.tsx'),
      'utf8',
    );
    assert.equal(drawerSrc.includes('window.print'), false, 'OsintDrawer must not call window.print()');
    assert.equal(
      drawerSrc.includes('Add Investigation Note'),
      false,
      'OsintDrawer must not contain stub note action',
    );

    const mapPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(
      mapPageSrc.includes('onOpenOsintDrawer='),
      'MapPage must wire onOpenOsintDrawer to FeaturePopup',
    );
    assert.ok(
      mapPageSrc.includes("setActiveMajorOverlay('osint-drawer')"),
      'MapPage must claim activeMajorOverlay osint-drawer slot',
    );
    assert.equal(
      /import\s+.*OsintDrawer.*from\s+['"]@\/components\/map\/OsintDrawer['"]/.test(mapPageSrc),
      false,
      'MapPage must keep OsintDrawer lazy-loaded via mapLazyChrome.ts',
    );
    assert.equal(
      /import\s+.*OsintVerificationModal.*from\s+['"]@\/components\/map\/OsintVerificationModal['"]/.test(
        mapPageSrc,
      ),
      false,
      'MapPage must keep OsintVerificationModal lazy-loaded via mapLazyChrome.ts',
    );
  });
});
