/**
 * ============================================================
 * FILE: src/components/map/__tests__/ParcelHoverTooltip.imperative.unit.test.tsx
 * PURPOSE:
 *   Regression and performance-contract tests verifying:
 *   1. Zero React renders in host page, sibling panels, and ParcelHoverTooltip
 *      during intra-parcel pointer movement (60-frame sweep) while DOM
 *      translate3d positioning updates with viewport edge clamping.
 *   2. Scoped tooltip content updates and SpatialComputationService.coctFY2025
 *      recalculation only when the hovered parcel ID transitions.
 *   3. Imperative MapLibre GeoJSONSource.setData() updates on hover-highlight-src
 *      with style-reload re-sync and undefined-source guards.
 *   4. Post-pan sub-threshold camera drift suppression via
 *      hasMeaningfulViewStateChange() and committed viewState tracking.
 *
 * HARNESS: node:test + jsdom + React 19 createRoot + act.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import { ParcelHoverTooltip } from '../ParcelHoverTooltip';
import {
  computeClampedTooltipPosition,
  createParcelHoverController,
  EMPTY_HOVER_FEATURE_COLLECTION,
  getHoverFeatureId,
  hasMeaningfulViewStateChange,
  HOVER_HIGHLIGHT_SOURCE_ID,
  type HoverFeatureCollection,
  type HoverFeatureLike,
  type MapLikeForHover,
  type ViewStateComparable,
} from '../parcelHoverController';
import { SpatialComputationService } from '@/services/SpatialComputationService';

function makeParcelFeature(
  id: number,
  erfNumber: string,
  suburb: string,
  valuation: number,
  zoning: string
): HoverFeatureLike {
  return {
    id,
    source: 'cadastre-parcels',
    layer: { id: 'layer-cadastre-fill' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.42, -33.92],
          [18.421, -33.92],
          [18.421, -33.921],
          [18.42, -33.921],
          [18.42, -33.92],
        ],
      ],
    },
    properties: {
      ERF_NMBR: erfNumber,
      ALLOTMENT_AREA: suburb,
      VALUATION: valuation,
      ZONING: zoning,
      SHAPE_AREA: 640,
    },
  };
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  Object.defineProperty(dom.window, 'innerWidth', {
    value: 1280,
    writable: true,
    configurable: true,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Imperative MapLibre highlight and DOM tooltip positioning', () => {
  it('updates DOM translate3d with edge clamping and triggers zero React renders during intra-parcel movement', async () => {
    await withDom(async ({ container, mount }) => {
      const controller = createParcelHoverController();
      const setDataCalls: HoverFeatureCollection[] = [];
      const mockMap: MapLikeForHover = {
        getSource: (id: string) =>
          id === HOVER_HIGHLIGHT_SOURCE_ID
            ? { setData: (data) => setDataCalls.push(data) }
            : undefined,
      };

      const origCoct = SpatialComputationService.coctFY2025;
      let coctCalls = 0;
      SpatialComputationService.coctFY2025 = (...args) => {
        coctCalls += 1;
        return origCoct.apply(SpatialComputationService, args);
      };

      let hostRenders = 0;
      let siblingRenders = 0;
      let tooltipRenders = 0;

      const SiblingPanel = () => {
        siblingRenders += 1;
        return React.createElement('aside', { 'data-testid': 'sibling-panel' }, 'Details');
      };

      const TrackedTooltip = () => {
        tooltipRenders += 1;
        return React.createElement(ParcelHoverTooltip, { controller });
      };

      const Host = () => {
        hostRenders += 1;
        return React.createElement(
          'div',
          null,
          React.createElement(SiblingPanel),
          React.createElement(TrackedTooltip)
        );
      };

      try {
        await mount(React.createElement(Host));
        assert.strictEqual(hostRenders, 1);
        assert.strictEqual(siblingRenders, 1);
        assert.strictEqual(tooltipRenders, 1);
        assert.strictEqual(coctCalls, 0);

        const parcelA = makeParcelFeature(
          101,
          '1042',
          'Gardens',
          4200000,
          'SR1 - Single Residential'
        );
        const parcelB = makeParcelFeature(
          202,
          '2088',
          'Sea Point',
          7800000,
          'GR4 - General Residential'
        );

        // Enter Parcel A (frame 0)
        await act(async () => {
          controller.updateTooltip(parcelA, { x: 200, y: 260 });
          controller.updateHighlight(mockMap, parcelA);
        });

        assert.strictEqual(hostRenders, 1, 'MapPage host must not re-render on hover');
        assert.strictEqual(siblingRenders, 1, 'Sibling panels must not re-render on hover');
        assert.strictEqual(coctCalls, 1, 'coctFY2025 must compute once on entering Parcel A');
        assert.strictEqual(
          setDataCalls.length,
          1,
          'setData must be called once on entering Parcel A'
        );
        assert.ok(container.textContent?.includes('Erf 1042'));

        const positioner = container.querySelector(
          '[data-testid="parcel-hover-tooltip-positioner"]'
        ) as HTMLElement;
        assert.ok(positioner, 'Outer DOM positioner wrapper must exist');
        assert.ok(
          positioner.className.includes('pointer-events-none'),
          'Outer wrapper must preserve pointer-events-none'
        );
        assert.match(positioner.style.transform, /^translate3d\(215px,\s*150px,\s*0(?:px)?\)$/);

        const tooltipRendersAfterEnter = tooltipRenders;

        // Sweep 59 frames inside Parcel A, including edge clamping near right & top edges
        await act(async () => {
          for (let i = 1; i < 60; i += 1) {
            const x = 200 + i * 20; // exceeds 1280 - 250 = 1030 on later frames
            const y = Math.max(0, 260 - i * 5); // drops below top floor 20 on later frames
            controller.updateTooltip(parcelA, { x, y });
            controller.updateHighlight(mockMap, parcelA);
          }
        });

        assert.strictEqual(hostRenders, 1, 'Zero host renders during 59 intra-parcel frames');
        assert.strictEqual(siblingRenders, 1, 'Zero sibling renders during 59 intra-parcel frames');
        assert.strictEqual(
          tooltipRenders,
          tooltipRendersAfterEnter,
          'Zero ParcelHoverTooltip wrapper renders during intra-parcel movement'
        );
        assert.strictEqual(
          coctCalls,
          1,
          'coctFY2025 must not recompute while moving inside the same parcel'
        );
        assert.strictEqual(
          setDataCalls.length,
          1,
          'setData must not re-run while moving inside the same parcel'
        );

        // Last frame had x = 1380 -> clamped to 1280 - 250 = 1030; y = 0 -> clamped to 20
        const expectedLast = computeClampedTooltipPosition(200 + 59 * 20, 0, 1280);
        assert.strictEqual(expectedLast.x, 1030);
        assert.strictEqual(expectedLast.y, 20);
        assert.match(positioner.style.transform, /^translate3d\(1030px,\s*20px,\s*0(?:px)?\)$/);

        // Cross into Parcel B
        await act(async () => {
          controller.updateTooltip(parcelB, { x: 400, y: 310 });
          controller.updateHighlight(mockMap, parcelB);
        });

        assert.strictEqual(hostRenders, 1, 'Host still has zero renders on parcel transition');
        assert.strictEqual(
          siblingRenders,
          1,
          'Sibling still has zero renders on parcel transition'
        );
        assert.strictEqual(coctCalls, 2, 'coctFY2025 recomputes once on crossing to Parcel B');
        assert.strictEqual(setDataCalls.length, 2, 'setData called once on crossing to Parcel B');
        assert.strictEqual(setDataCalls[1].features[0].properties.ERF_NMBR, '2088');
        assert.ok(container.textContent?.includes('Erf 2088'));
        assert.match(positioner.style.transform, /^translate3d\(415px,\s*200px,\s*0(?:px)?\)$/);

        // Clear on mouseleave
        await act(async () => {
          controller.clearAll(mockMap);
        });

        assert.strictEqual(setDataCalls.length, 3, 'clearAll resets hover-highlight-src');
        assert.deepStrictEqual(setDataCalls[2], EMPTY_HOVER_FEATURE_COLLECTION);
      } finally {
        SpatialComputationService.coctFY2025 = origCoct;
      }
    });
  });

  it('guards undefined MapLibre sources and re-syncs active highlight cleanly after style reloads', () => {
    const controller = createParcelHoverController();
    const parcelA = makeParcelFeature(501, '5010', 'Claremont', 5100000, 'SR1');

    // Before map init / when source is missing -> must never throw
    assert.strictEqual(controller.updateHighlight(null, parcelA), false);
    assert.strictEqual(controller.updateHighlight({ getSource: () => undefined }, parcelA), false);
    assert.strictEqual(
      controller.updateHighlight(
        {
          getSource: () => {
            throw new Error('Style not loaded');
          },
        },
        parcelA
      ),
      false
    );
    assert.strictEqual(controller.handleStyleReload(undefined), false);

    // Style finishes loading and source is now mounted -> handleStyleReload re-syncs parcelA
    const style1Writes: HoverFeatureCollection[] = [];
    const mapStyle1: MapLikeForHover = {
      getSource: (id) =>
        id === HOVER_HIGHLIGHT_SOURCE_ID
          ? { setData: (data) => style1Writes.push(data) }
          : undefined,
    };

    assert.strictEqual(controller.handleStyleReload(mapStyle1), true);
    assert.strictEqual(style1Writes.length, 1);
    assert.strictEqual(style1Writes[0].features[0].properties.ERF_NMBR, '5010');

    // Same parcel after sync does not redundantly call setData
    assert.strictEqual(controller.updateHighlight(mapStyle1, parcelA), false);
    assert.strictEqual(style1Writes.length, 1);

    // Basemap/theme switch recreates source -> handleStyleReload re-syncs onto new source
    const style2Writes: HoverFeatureCollection[] = [];
    const mapStyle2: MapLikeForHover = {
      getSource: (id) =>
        id === HOVER_HIGHLIGHT_SOURCE_ID
          ? { setData: (data) => style2Writes.push(data) }
          : undefined,
    };

    assert.strictEqual(controller.handleStyleReload(mapStyle2), true);
    assert.strictEqual(style2Writes.length, 1);
    assert.strictEqual(style2Writes[0].features[0].properties.ERF_NMBR, '5010');

    // Feature ID stability check for features without top-level id
    const propOnlyA: HoverFeatureLike = {
      source: 'cct',
      properties: { ERF_NMBR: '77', ALLOTMENT_AREA: 'Rondebosch' },
    };
    const propOnlyB: HoverFeatureLike = {
      source: 'cct',
      properties: { ERF_NMBR: '77', ALLOTMENT_AREA: 'Newlands' },
    };
    assert.notStrictEqual(getHoverFeatureId(propOnlyA), getHoverFeatureId(propOnlyB));
  });

  it('suppresses viewState updates for sub-threshold camera drift after multiple pans', async () => {
    await withDom(async ({ mount }) => {
      const initial: ViewStateComparable = {
        latitude: -33.9249,
        longitude: 18.4241,
        zoom: 14,
        pitch: 0,
        bearing: 0,
      };

      let renders = 0;
      let triggerMoveEnd: (next: ViewStateComparable) => void = () => {};

      const CameraHarness = () => {
        renders += 1;
        const [viewState, setViewState] = useState<ViewStateComparable>(initial);
        const committedRef = useRef<ViewStateComparable>(viewState);
        committedRef.current = viewState;

        triggerMoveEnd = (next: ViewStateComparable) => {
          if (hasMeaningfulViewStateChange(committedRef.current, next)) {
            committedRef.current = next;
            setViewState((prev) => (hasMeaningfulViewStateChange(prev, next) ? next : prev));
          }
        };

        return React.createElement('div', null, `${viewState.latitude},${viewState.longitude}`);
      };

      await mount(React.createElement(CameraHarness));
      assert.strictEqual(renders, 1);

      // Pan 1: meaningful move to Camps Bay
      const pan1: ViewStateComparable = {
        latitude: -33.951,
        longitude: 18.378,
        zoom: 15,
        pitch: 0,
        bearing: 0,
      };
      await act(async () => {
        triggerMoveEnd(pan1);
      });
      assert.strictEqual(renders, 2, 'First meaningful pan commits once');

      // Multiple sub-pixel drift events after Pan 1 (previously bypassed stale initial closure)
      await act(async () => {
        for (let i = 1; i <= 10; i += 1) {
          triggerMoveEnd({
            latitude: pan1.latitude + 0.00005,
            longitude: pan1.longitude - 0.00004,
            zoom: pan1.zoom + 0.0005,
            pitch: pan1.pitch + 0.05,
            bearing: pan1.bearing + 0.05,
          });
        }
      });
      assert.strictEqual(
        renders,
        2,
        'Sub-threshold drift after Pan 1 must trigger zero viewState updates'
      );

      // Pan 2: meaningful move to Constantia
      const pan2: ViewStateComparable = {
        latitude: -34.031,
        longitude: 18.419,
        zoom: 15.5,
        pitch: 20,
        bearing: 15,
      };
      await act(async () => {
        triggerMoveEnd(pan2);
      });
      assert.strictEqual(renders, 3, 'Second meaningful pan commits once');

      // Sub-pixel drift after Pan 2
      await act(async () => {
        triggerMoveEnd({
          latitude: pan2.latitude + 0.00009,
          longitude: pan2.longitude + 0.00009,
          zoom: pan2.zoom + 0.0009,
          pitch: pan2.pitch + 0.09,
          bearing: pan2.bearing + 0.09,
        });
      });
      assert.strictEqual(
        renders,
        3,
        'Sub-threshold drift after Pan 2 must trigger zero viewState updates'
      );
    });
  });

  it('benchmarks 60-frame multi-parcel pointer sweep: imperative vs legacy React-state baseline', async (t) => {
    const parcels = [
      makeParcelFeature(1, '1001', 'Oranjezicht', 4500000, 'SR1'),
      makeParcelFeature(2, '1002', 'Tamboerskloof', 6200000, 'GR2'),
      makeParcelFeature(3, '1003', 'Higgovale', 9100000, 'SR1'),
    ];

    // 1. Legacy baseline: setState on parent on every frame (60 frames across 3 parcels)
    let legacyHostRenders = 0;
    let legacySiblingRenders = 0;
    let legacyElapsedMs = 0;

    await withDom(async ({ mount }) => {
      let pushFrame: (feat: HoverFeatureLike, x: number, y: number) => void = () => {};

      const Sibling = () => {
        legacySiblingRenders += 1;
        return React.createElement('div', null, 'Sibling');
      };

      const LegacyHost = () => {
        legacyHostRenders += 1;
        const [hovered, setHovered] = useState<{
          lngLat: { x: number; y: number };
          properties: any;
        } | null>(null);
        pushFrame = (feat, x, y) => {
          setHovered({ lngLat: { x, y }, properties: feat.properties });
        };
        return React.createElement(
          'div',
          null,
          React.createElement(Sibling),
          React.createElement(ParcelHoverTooltip, { feature: hovered })
        );
      };

      await mount(React.createElement(LegacyHost));
      const t0 = performance.now();
      for (let frame = 0; frame < 60; frame += 1) {
        const parcel = parcels[Math.floor(frame / 20)];
        await act(async () => {
          pushFrame(parcel, 150 + frame * 10, 220 + (frame % 15));
        });
      }
      legacyElapsedMs = performance.now() - t0;
    });

    // 2. Imperative path: zero parent/sibling renders, only 3 tooltip content transitions
    let imperativeHostRenders = 0;
    let imperativeSiblingRenders = 0;
    let imperativeElapsedMs = 0;

    await withDom(async ({ mount }) => {
      const controller = createParcelHoverController();
      const setDataCalls: HoverFeatureCollection[] = [];
      const mockMap: MapLikeForHover = {
        getSource: (id) =>
          id === HOVER_HIGHLIGHT_SOURCE_ID
            ? { setData: (data) => setDataCalls.push(data) }
            : undefined,
      };

      const Sibling = () => {
        imperativeSiblingRenders += 1;
        return React.createElement('div', null, 'Sibling');
      };

      const ImperativeHost = () => {
        imperativeHostRenders += 1;
        return React.createElement(
          'div',
          null,
          React.createElement(Sibling),
          React.createElement(ParcelHoverTooltip, { controller })
        );
      };

      await mount(React.createElement(ImperativeHost));
      const t0 = performance.now();
      for (let frame = 0; frame < 60; frame += 1) {
        const parcel = parcels[Math.floor(frame / 20)];
        await act(async () => {
          controller.updateTooltip(parcel, { x: 150 + frame * 10, y: 220 + (frame % 15) });
          controller.updateHighlight(mockMap, parcel);
        });
      }
      imperativeElapsedMs = performance.now() - t0;
      assert.strictEqual(
        setDataCalls.length,
        3,
        'Exactly 3 setData calls across 3 parcels in 60 frames'
      );
    });

    t.diagnostic(
      `60-frame sweep (3 parcels): legacy host=${legacyHostRenders} sibling=${legacySiblingRenders} (${legacyElapsedMs.toFixed(2)}ms) vs imperative host=${imperativeHostRenders} sibling=${imperativeSiblingRenders} (${imperativeElapsedMs.toFixed(2)}ms)`
    );

    assert.strictEqual(legacyHostRenders, 61, 'Legacy baseline re-renders host on all 60 frames');
    assert.strictEqual(
      imperativeHostRenders,
      1,
      'Imperative path has 0 extra host renders across 60 frames'
    );
    assert.strictEqual(
      imperativeSiblingRenders,
      1,
      'Imperative path has 0 extra sibling renders across 60 frames'
    );
  });

  it('dismisses active tooltip via dismissTooltip() until pointer enters a new parcel', async () => {
    await withDom(async ({ container, mount }) => {
      const controller = createParcelHoverController();
      const parcelA = makeParcelFeature(301, '3010', 'Newlands', 6100000, 'SR1');
      const parcelB = makeParcelFeature(302, '3020', 'Rondebosch', 5400000, 'SR1');

      await mount(React.createElement(ParcelHoverTooltip, { controller }));

      // Nothing visible yet -> dismissTooltip returns false
      assert.strictEqual(controller.dismissTooltip(), false);

      // Enter Parcel A
      await act(async () => {
        controller.updateTooltip(parcelA, { x: 240, y: 260 });
      });
      assert.ok(container.textContent?.includes('Erf 3010'));

      // Escape calls dismissTooltip -> returns true and hides card
      await act(async () => {
        assert.strictEqual(controller.dismissTooltip(), true);
      });
      assert.strictEqual(controller.getContentSnapshot(), null);
      assert.strictEqual(controller.dismissTooltip(), false);

      // Continued intra-parcel mousemove on Parcel A stays dismissed
      await act(async () => {
        controller.updateTooltip(parcelA, { x: 255, y: 270 });
      });
      assert.strictEqual(controller.getContentSnapshot(), null);

      // Moving to Parcel B clears dismissedId and shows Parcel B
      await act(async () => {
        controller.updateTooltip(parcelB, { x: 320, y: 290 });
      });
      assert.ok(container.textContent?.includes('Erf 3020'));
      assert.strictEqual(controller.getContentSnapshot()?.id, 'cadastre-parcels:302');
    });
  });

  it('pauses cursor repositioning when hovering inner parcel card and clears on wheel', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const controller = createParcelHoverController();
      const parcelA = makeParcelFeature(401, '4010', 'Observatory', 3200000, 'GR2');

      let renders = 0;
      const Tracked = () => {
        renders += 1;
        return React.createElement(ParcelHoverTooltip, { controller });
      };

      await mount(React.createElement(Tracked));

      await act(async () => {
        controller.updateTooltip(parcelA, { x: 200, y: 260 });
      });

      const positioner = container.querySelector(
        '[data-testid="parcel-hover-tooltip-positioner"]'
      ) as HTMLElement;
      const card = container.querySelector('[data-testid="parcel-hover-card"]') as HTMLElement;
      assert.ok(positioner.className.includes('pointer-events-none'));
      assert.ok(card, 'Inner parcel card must exist');
      assert.ok(
        card.className.includes('pointer-events-auto'),
        'Inner parcel card must accept pointer hover'
      );
      assert.match(positioner.style.transform, /^translate3d\(215px,\s*150px,\s*0(?:px)?\)$/);

      const rendersBeforeHover = renders;

      // Hover onto card -> pauses repositioning without React re-render
      await act(async () => {
        card.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
      });
      assert.strictEqual(controller.isCardHovered(), true);
      assert.strictEqual(renders, rendersBeforeHover);

      // Map mousemove while hovering card does not reposition
      await act(async () => {
        controller.updateTooltip(parcelA, { x: 500, y: 400 });
      });
      assert.match(positioner.style.transform, /^translate3d\(215px,\s*150px,\s*0(?:px)?\)$/);

      // Wheel over card immediately clears tooltip so map panning/zooming is unobstructed
      await act(async () => {
        card.dispatchEvent(new dom.window.Event('wheel', { bubbles: true }));
      });
      assert.strictEqual(controller.getContentSnapshot(), null);
      assert.strictEqual(controller.isCardHovered(), false);
    });
  });
});
