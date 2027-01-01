/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapHoverAndDriftGuard.unit.test.ts
 * PURPOSE:
 *   Unit and regression tests for:
 *   1. src/store/mapHoverStore.ts equality guards and imperative actions
 *   2. Hover leaf isolation (ParcelHoverTooltip + ParcelHoverHighlightLayer)
 *      measuring before-and-after render counts of MapPage and
 *      RightDetailDrawer during a 60-frame pointer sweep
 *   3. src/pages/app/map/cameraDriftGuard.ts and post-pan sub-pixel drift
 *      suppression across multiple pans
 *   4. Static regression guard verifying MapPage.tsx remains unsubscribed
 *      from hover state and uses the drift guard helpers
 *
 * HARNESS: node:test + jsdom + React 19 createRoot/act.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test fixtures construct synthetic GeoJSON/MapLibre features */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useCallback, useEffect, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import {
  getHoveredFeatureId,
  useMapHoverStore,
} from '@/store/mapHoverStore';
import {
  computeClampedTooltipPosition,
  ParcelHoverTooltip,
} from '@/components/map/ParcelHoverTooltip';
import {
  APP_ROOT_CONTAINER_ID,
  CONTEXT_MENU_SIZE,
  DEFAULT_FALLBACK_VIEWPORT_HEIGHT,
  DEFAULT_FALLBACK_VIEWPORT_WIDTH,
  DEFAULT_OVERLAY_PADDING,
  DRAW_HINT_OFFSET,
  DRAW_HINT_SIZE,
  MAP_CONTAINER_ELEMENT_ID,
  PARCEL_TOOLTIP_SIZE,
  computeClampedOverlayPosition,
  getMapContainerBounds,
  getRelativeMapContainerBounds,
} from '@/components/map/mapOverlayPosition';
import {
  HOVER_HIGHLIGHT_PAINT,
  ParcelHoverHighlightLayer,
} from '@/components/map/ParcelHoverHighlightLayer';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  CAMERA_DRIFT_THRESHOLDS,
  exceedsCameraDriftThreshold,
  reconcileCameraViewState,
  type CameraViewState,
} from '../cameraDriftGuard';
import type { ParcelRecord } from '@/types/domain';

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withDom(
  fn: (ctx: { container: HTMLElement; mount: (element: React.ReactElement) => Promise<void> }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevSVGElement = (globalThis as Record<string, unknown>).SVGElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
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
    await fn({ container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeParcelFeature(id: number, erfNumber: string, suburb: string, zoning: string, valuation: number) {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [[[18.42, -33.92], [18.421, -33.92], [18.421, -33.921], [18.42, -33.92]]],
    },
    properties: {
      OBJECTID: id,
      ERF_NMBR: erfNumber,
      ALLOTMENT_AREA: suburb,
      ZONING: zoning,
      VALUATION: valuation,
      SHAPE_AREA: 540,
    },
  };
}

describe('mapHoverStore equality guards', () => {
  beforeEach(() => {
    useMapHoverStore.getState().clearHover();
  });

  it('extracts stable feature IDs from feature.id and common parcel properties', () => {
    assert.strictEqual(getHoveredFeatureId(null), null);
    assert.strictEqual(getHoveredFeatureId({ id: 42, properties: { OBJECTID: 99 } }), 42);
    assert.strictEqual(getHoveredFeatureId({ properties: { SL_LAND_PRCL_KEY: 'PRCL-1' } }), 'PRCL-1');
    assert.strictEqual(getHoveredFeatureId({ properties: { OBJECTID: 101 } }), 101);
    assert.strictEqual(getHoveredFeatureId({ properties: { ERF_NMBR: '12345' } }), '12345');
    assert.strictEqual(getHoveredFeatureId({ properties: {} }), null);
  });

  it('suppresses hoveredFeature subscriber notifications when feature ID is unchanged across frames', () => {
    let featureNotifications = 0;
    let prevFeature = useMapHoverStore.getState().hoveredFeature;
    const unsub = useMapHoverStore.subscribe((state) => {
      if (state.hoveredFeature !== prevFeature) {
        prevFeature = state.hoveredFeature;
        featureNotifications += 1;
      }
    });

    try {
      const f1a = makeParcelFeature(1001, '1001', 'Camps Bay', 'SR1', 5_500_000);
      const f1b = makeParcelFeature(1001, '1001', 'Camps Bay', 'SR1', 5_500_000);
      const f2 = makeParcelFeature(1002, '1002', 'Sea Point', 'GR2', 8_200_000);

      useMapHoverStore.getState().setHoveredFeature(f1a);
      assert.strictEqual(featureNotifications, 1, 'initial feature write notifies once');

      // Different object instance, identical feature ID -> must be a no-op
      useMapHoverStore.getState().setHoveredFeature(f1b);
      assert.strictEqual(featureNotifications, 1, 'same feature ID must not notify subscribers');

      // Different feature ID -> must notify
      useMapHoverStore.getState().setHoveredFeature(f2);
      assert.strictEqual(featureNotifications, 2, 'new feature ID must notify subscribers');

      // Clearing once notifies; repeated null clears must be no-ops
      useMapHoverStore.getState().setHoveredFeature(null);
      useMapHoverStore.getState().setHoveredFeature(null);
      assert.strictEqual(featureNotifications, 3, 'repeated null writes must not notify');
    } finally {
      unsub();
    }
  });

  it('suppresses redundant hoveredParcel and clearHover notifications', () => {
    let notifications = 0;
    const unsub = useMapHoverStore.subscribe(() => {
      notifications += 1;
    });

    try {
      // Already null -> no-op
      useMapHoverStore.getState().setHoveredParcel(null);
      useMapHoverStore.getState().clearHover();
      assert.strictEqual(notifications, 0);

      const props = { ERF_NMBR: '500' };
      useMapHoverStore.getState().setHoveredParcel({ lngLat: { x: 100, y: 200 }, properties: props });
      assert.strictEqual(notifications, 1);

      // Identical coordinates & properties reference -> no-op
      useMapHoverStore.getState().setHoveredParcel({ lngLat: { x: 100, y: 200 }, properties: props });
      assert.strictEqual(notifications, 1);

      // Moved pointer -> notifies
      useMapHoverStore.getState().setHoveredParcel({ lngLat: { x: 105, y: 202 }, properties: props });
      assert.strictEqual(notifications, 2);

      // clearHover clears once, second call is a no-op
      useMapHoverStore.getState().clearHover();
      useMapHoverStore.getState().clearHover();
      assert.strictEqual(notifications, 3);
      assert.strictEqual(useMapHoverStore.getState().hoveredParcel, null);
      assert.strictEqual(useMapHoverStore.getState().hoveredFeature, null);
    } finally {
      unsub();
    }
  });
});

describe('hover leaf isolation & 60-frame pointer sweep render counts', () => {
  beforeEach(() => {
    useMapHoverStore.getState().clearHover();
  });

  it('produces 0 MapPage and RightDetailDrawer re-renders across a 60-frame sweep (vs 60 before)', async () => {
    await withDom(async ({ container, mount }) => {
      // --- 1. Baseline (pre-fix pattern: hover state in MapPage root) ---
      let baselineMapPageRenders = 0;
      let baselineDrawerRenders = 0;
      let triggerBaselineHover: ((p: any, f: any) => void) | null = null;

      const UnmemoizedDrawer = ({ onRender }: { onRender: () => void }) => {
        onRender();
        return React.createElement('aside', { 'data-testid': 'right-detail-drawer' }, 'Drawer');
      };

      const BaselineMapPage = () => {
        baselineMapPageRenders += 1;
        const [, setHoveredParcel] = useState<any>(null);
        const [, setHoveredFeature] = useState<any>(null);
        triggerBaselineHover = (p, f) => {
          setHoveredParcel(p);
          setHoveredFeature(f);
        };
        return React.createElement(UnmemoizedDrawer, {
          onRender: () => {
            baselineDrawerRenders += 1;
          },
        });
      };

      await mount(React.createElement(BaselineMapPage));
      assert.strictEqual(baselineMapPageRenders, 1);
      assert.strictEqual(baselineDrawerRenders, 1);

      for (let frame = 0; frame < 60; frame++) {
        const parcelIdx = Math.floor(frame / 20);
        const feat = makeParcelFeature(100 + parcelIdx, String(100 + parcelIdx), 'Claremont', 'SR1', 4_000_000);
        await act(async () => {
          triggerBaselineHover?.({ lngLat: { x: 200 + frame, y: 300 + frame }, properties: feat.properties }, feat);
        });
      }
      assert.strictEqual(baselineMapPageRenders - 1, 60, 'baseline MapPage re-renders 60 times during 60-frame sweep');
      assert.strictEqual(baselineDrawerRenders - 1, 60, 'baseline RightDetailDrawer re-renders 60 times during 60-frame sweep');

      // --- 2. Isolated (post-fix pattern: mapHoverStore + leaf subscribers) ---
      let isolatedMapPageRenders = 0;
      let isolatedDrawerRenders = 0;
      let highlightLayerRenders = 0;
      let lastSourceProps: any = null;
      let lastLayerProps: any = null;

      const MockSource = (props: any) => {
        highlightLayerRenders += 1;
        lastSourceProps = props;
        return React.createElement('div', { 'data-source-id': props.id }, props.children);
      };
      const MockLayer = (props: any) => {
        lastLayerProps = props;
        return React.createElement('div', { 'data-layer-id': props.id });
      };

      const selectedErfFallback: ParcelRecord = {
        id: 'erf-fallback',
        erfNumber: '9999',
        allotmentArea: 'Newlands',
        zoning: 'SR1 - Single Residential',
        lastValuation: 6_000_000,
        pricePerSqm: 10_000,
      } as ParcelRecord;

      const IsolatedMapPage = ({ record }: { record: ParcelRecord | null }) => {
        isolatedMapPageRenders += 1;
        return React.createElement(
          'div',
          null,
          React.createElement(UnmemoizedDrawer, {
            onRender: () => {
              isolatedDrawerRenders += 1;
            },
          }),
          React.createElement(ParcelHoverHighlightLayer, {
            SourceComponent: MockSource,
            LayerComponent: MockLayer,
          }),
          React.createElement(ParcelHoverTooltip, { record })
        );
      };

      await mount(React.createElement(IsolatedMapPage, { record: null }));
      assert.strictEqual(isolatedMapPageRenders, 1);
      assert.strictEqual(isolatedDrawerRenders, 1);
      assert.strictEqual(highlightLayerRenders, 0);

      // Simulate 60 pointer-move frames spanning 3 distinct parcels (20 frames per parcel)
      const parcels = [
        { id: 201, erf: '2010', suburb: 'Sea Point', zoning: 'GR4', valuation: 7_500_000 },
        { id: 202, erf: '2020', suburb: 'Green Point', zoning: 'MU2', valuation: 9_250_000 },
        { id: 203, erf: '2030', suburb: 'Gardens', zoning: 'SR1 - Single Residential', valuation: 4_800_000 },
      ];

      for (let frame = 0; frame < 60; frame++) {
        const p = parcels[Math.floor(frame / 20)];
        const feat = makeParcelFeature(p.id, p.erf, p.suburb, p.zoning, p.valuation);
        await act(async () => {
          const store = useMapHoverStore.getState();
          store.setHoveredParcel({
            lngLat: { x: 180 + frame, y: 260 + frame },
            properties: feat.properties,
          });
          store.setHoveredFeature(feat);
        });
      }

      // Root and unmemoized drawer must have ZERO re-renders!
      assert.strictEqual(isolatedMapPageRenders - 1, 0, 'isolated MapPage must execute 0 re-renders during 60-frame sweep');
      assert.strictEqual(isolatedDrawerRenders - 1, 0, 'isolated RightDetailDrawer must execute 0 re-renders during 60-frame sweep');

      // Highlight layer should only render 3 times (once per distinct parcel ID, not 60 times!)
      assert.strictEqual(highlightLayerRenders, 3, 'ParcelHoverHighlightLayer must only re-render when feature ID changes');
      assert.strictEqual(lastSourceProps.id, 'hover-highlight-src');
      assert.strictEqual(lastSourceProps.type, 'geojson');
      assert.strictEqual(lastSourceProps.data.id, 203);
      assert.strictEqual(lastLayerProps.id, 'hover-highlight-layer');
      assert.strictEqual(lastLayerProps.type, 'line');
      assert.deepStrictEqual(lastLayerProps.paint, HOVER_HIGHLIGHT_PAINT);

      // Verify ParcelHoverTooltip content, coctFY2025 rates, and pointer-events-none
      const tooltipText = container.textContent || '';
      const expectedRates = Math.round(
        SpatialComputationService.coctFY2025(4_800_000, 'SR1 - Single Residential').monthlyPropertyRatesZar
      );
      assert.ok(tooltipText.includes('Erf 2030'), 'tooltip displays hovered erf number');
      assert.ok(tooltipText.includes('Gardens'), 'tooltip displays hovered suburb');
      assert.ok(tooltipText.includes('SR1 - Single Residential'), 'tooltip displays hovered zoning');
      assert.ok(tooltipText.includes('R 4.80M'), 'tooltip displays hovered valuation');
      assert.ok(
        tooltipText.includes(`R ${expectedRates.toLocaleString()} / mo`),
        'tooltip computes monthly rates via SpatialComputationService.coctFY2025'
      );
      assert.ok(
        container.innerHTML.includes('pointer-events-none'),
        'tooltip preserves pointer-events-none'
      );

      // Leaving viewport clears both tooltip and highlight with 0 root re-renders
      await act(async () => {
        useMapHoverStore.getState().clearHover();
      });
      assert.strictEqual(isolatedMapPageRenders - 1, 0);
      assert.strictEqual(container.querySelector('[data-source-id="hover-highlight-src"]'), null);
      assert.ok(!(container.textContent || '').includes('Erf 2030'));

      // Verify fallback to selectedErf (record prop) when hovered parcel omits properties
      await mount(React.createElement(IsolatedMapPage, { record: selectedErfFallback }));
      await act(async () => {
        useMapHoverStore.getState().setHoveredParcel({
          lngLat: { x: 250, y: 250 },
          properties: {},
        });
      });
      const fallbackText = container.textContent || '';
      assert.ok(fallbackText.includes('Erf 9999'), 'tooltip falls back to selectedErf.erfNumber');
      assert.ok(fallbackText.includes('Newlands'), 'tooltip falls back to selectedErf.allotmentArea');
      assert.ok(fallbackText.includes('R 6.00M'), 'tooltip falls back to selectedErf.lastValuation');
    });
  });

  it('clamps tooltip coordinates on all four edges and falls back to 1280x720 without window', () => {
    // Normal in-bounds coordinates: +15x, -110y (within 1280x720, padding 12)
    assert.deepStrictEqual(computeClampedTooltipPosition(400, 310, 1280), {
      x: 415,
      y: 200,
    });

    // Right-edge + top-edge clamping:
    // maxX = 1280 - 256 (w-64) - 12 = 1012; minY = 12
    assert.deepStrictEqual(computeClampedTooltipPosition(1380, 0, 1280), {
      x: 1012,
      y: 12,
    });

    // Left-edge + bottom-edge clamping:
    // minX = 12; maxY = 720 - 240 - 12 = 468
    assert.deepStrictEqual(computeClampedTooltipPosition(-50, 720, 1280), {
      x: 12,
      y: 468,
    });

    // Custom viewport width & height clamping
    assert.deepStrictEqual(
      computeClampedTooltipPosition(800, 600, 900, { viewportHeight: 500 }),
      {
        x: 900 - PARCEL_TOOLTIP_SIZE.width - DEFAULT_OVERLAY_PADDING,
        y: 500 - PARCEL_TOOLTIP_SIZE.height - DEFAULT_OVERLAY_PADDING,
      }
    );

    // Container offset translation (e.g. desktop left sidebar 283px + top header 56px)
    const desktopMapBounds = { left: 283, top: 56, width: 997, height: 664 };
    assert.deepStrictEqual(computeClampedTooltipPosition(100, 200, desktopMapBounds), {
      x: 283 + 100 + 15,
      y: 56 + 200 - 110,
    });
    // Left-edge clamp stays inside map canvas (never overlaps 283px sidebar)
    assert.deepStrictEqual(computeClampedTooltipPosition(-40, 0, desktopMapBounds), {
      x: 283 + DEFAULT_OVERLAY_PADDING,
      y: 56 + DEFAULT_OVERLAY_PADDING,
    });
    // Bottom-right clamp stays inside map canvas with zero overflow
    assert.deepStrictEqual(computeClampedTooltipPosition(995, 660, desktopMapBounds), {
      x: 283 + 997 - PARCEL_TOOLTIP_SIZE.width - DEFAULT_OVERLAY_PADDING,
      y: 56 + 664 - PARCEL_TOOLTIP_SIZE.height - DEFAULT_OVERLAY_PADDING,
    });

    // Non-DOM fallback when window is undefined uses 1280x720 default bounds
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).document;
    try {
      assert.deepStrictEqual(getMapContainerBounds(), {
        left: 0,
        top: 0,
        width: DEFAULT_FALLBACK_VIEWPORT_WIDTH,
        height: DEFAULT_FALLBACK_VIEWPORT_HEIGHT,
      });
      assert.deepStrictEqual(computeClampedTooltipPosition(1200, 700), {
        x: DEFAULT_FALLBACK_VIEWPORT_WIDTH - PARCEL_TOOLTIP_SIZE.width - DEFAULT_OVERLAY_PADDING,
        y: DEFAULT_FALLBACK_VIEWPORT_HEIGHT - PARCEL_TOOLTIP_SIZE.height - DEFAULT_OVERLAY_PADDING,
      });
    } finally {
      if (prevWindow !== undefined) {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      if (prevDocument !== undefined) {
        (globalThis as Record<string, unknown>).document = prevDocument;
      }
    }
  });

  it('positions context menu and draw hint via shared overlay helper with 4-edge clamping', async () => {
    // Container-space draw hint clamping (right & bottom edges)
    const mapBounds = { left: 283, top: 56, width: 997, height: 664 };
    assert.deepStrictEqual(
      computeClampedOverlayPosition({
        point: { x: 980, y: 650 },
        containerBounds: mapBounds,
        overlaySize: DRAW_HINT_SIZE,
        offset: DRAW_HINT_OFFSET,
        padding: DEFAULT_OVERLAY_PADDING,
        coordinateSpace: 'container',
      }),
      {
        x: 997 - DRAW_HINT_SIZE.width - DEFAULT_OVERLAY_PADDING,
        y: 664 - DRAW_HINT_SIZE.height - DEFAULT_OVERLAY_PADDING,
      }
    );
    // Container-space draw hint left & top clamping
    assert.deepStrictEqual(
      computeClampedOverlayPosition({
        point: { x: -20, y: -20 },
        containerBounds: mapBounds,
        overlaySize: DRAW_HINT_SIZE,
        offset: DRAW_HINT_OFFSET,
        padding: DEFAULT_OVERLAY_PADDING,
        coordinateSpace: 'container',
      }),
      {
        x: DEFAULT_OVERLAY_PADDING,
        y: DEFAULT_OVERLAY_PADDING,
      }
    );

    // Narrow/short container safely pins to minX/minY without negative coordinates
    assert.deepStrictEqual(
      computeClampedOverlayPosition({
        point: { x: 100, y: 100 },
        containerBounds: { left: 50, top: 20, width: 120, height: 80 },
        overlaySize: CONTEXT_MENU_SIZE,
        padding: DEFAULT_OVERLAY_PADDING,
        coordinateSpace: 'viewport',
      }),
      {
        x: 50 + DEFAULT_OVERLAY_PADDING,
        y: 20 + DEFAULT_OVERLAY_PADDING,
      }
    );

    // Relative container translation (#unified-map-wrapper inside #app-root-container)
    await withDom(async () => {
      const rootEl = document.createElement('div');
      rootEl.id = APP_ROOT_CONTAINER_ID;
      rootEl.getBoundingClientRect = () =>
        ({ left: 0, top: 56, width: 1280, height: 664, right: 1280, bottom: 720, x: 0, y: 56, toJSON: () => ({}) }) as DOMRect;
      const mapEl = document.createElement('div');
      mapEl.id = MAP_CONTAINER_ELEMENT_ID;
      mapEl.getBoundingClientRect = () =>
        ({ left: 283, top: 56, width: 997, height: 664, right: 1280, bottom: 720, x: 283, y: 56, toJSON: () => ({}) }) as DOMRect;
      rootEl.appendChild(mapEl);
      document.body.appendChild(rootEl);

      const relBounds = getRelativeMapContainerBounds(MAP_CONTAINER_ELEMENT_ID, APP_ROOT_CONTAINER_ID);
      assert.deepStrictEqual(relBounds, { left: 283, top: 0, width: 997, height: 664 });

      // Right-click in-bounds translates by sidebar width (283px)
      assert.deepStrictEqual(
        computeClampedOverlayPosition({
          point: { x: 100, y: 120 },
          containerBounds: relBounds,
          overlaySize: CONTEXT_MENU_SIZE,
          padding: DEFAULT_OVERLAY_PADDING,
          coordinateSpace: 'viewport',
        }),
        { x: 383, y: 120 }
      );

      // Right-click near bottom-right corner clamps 208px menu inside visible bounds
      assert.deepStrictEqual(
        computeClampedOverlayPosition({
          point: { x: 990, y: 655 },
          containerBounds: relBounds,
          overlaySize: CONTEXT_MENU_SIZE,
          padding: DEFAULT_OVERLAY_PADDING,
          coordinateSpace: 'viewport',
        }),
        {
          x: 283 + 997 - CONTEXT_MENU_SIZE.width - DEFAULT_OVERLAY_PADDING,
          y: 664 - CONTEXT_MENU_SIZE.height - DEFAULT_OVERLAY_PADDING,
        }
      );
    });
  });

  it('supports explicit feature override prop on ParcelHoverTooltip with clamped positioning and z-tooltip', async () => {
    await withDom(async ({ container, mount }) => {
      Object.defineProperty(globalThis.window, 'innerWidth', {
        value: 1280,
        configurable: true,
      });
      Object.defineProperty(globalThis.window, 'innerHeight', {
        value: 720,
        configurable: true,
      });

      // Populate store with a different parcel to verify explicit `feature` prop takes precedence
      useMapHoverStore.getState().setHoveredParcel({
        lngLat: { x: 100, y: 200 },
        properties: {
          ERF_NMBR: '1111',
          ALLOTMENT_AREA: 'Store Suburb',
          ZONING: 'SR1',
          VALUATION: 2_500_000,
        },
      });

      await mount(
        React.createElement(ParcelHoverTooltip, {
          feature: {
            lngLat: { x: 1380, y: 0 },
            properties: {
              ERF_NMBR: '7777',
              ALLOTMENT_AREA: 'Oranjezicht',
              ZONING: 'GR2',
              VALUATION: 6_200_000,
              SHAPE_AREA: 480,
            },
          },
        })
      );

      const positioner = container.querySelector(
        '[data-testid="parcel-hover-tooltip-positioner"]'
      ) as HTMLElement | null;
      assert.ok(positioner, 'positioner mounts when explicit feature prop is provided');
      assert.match(positioner.style.transform, /^translate3d\(1012px,\s*12px,\s*0(?:px)?\)$/);
      assert.ok(
        positioner.className.includes('z-[var(--z-tooltip,60)]'),
        'tooltip positioner renders at z-[var(--z-tooltip,60)] above z-drawer (50)'
      );
      assert.ok(
        positioner.className.includes('pointer-events-none'),
        'outer tooltip positioner keeps pointer-events-none'
      );
      const card = container.querySelector('[data-testid="parcel-hover-card"]') as HTMLElement | null;
      assert.ok(
        card && card.className.includes('pointer-events-auto'),
        'inner tooltip card keeps pointer-events-auto for WCAG 2.2 SC 1.4.13'
      );

      // Verify desktop sidebar offset translation when #unified-map-wrapper has a measured rect
      const mapEl = document.createElement('div');
      mapEl.id = MAP_CONTAINER_ELEMENT_ID;
      mapEl.getBoundingClientRect = () =>
        ({ left: 283, top: 56, width: 997, height: 664, right: 1280, bottom: 720, x: 283, y: 56, toJSON: () => ({}) }) as DOMRect;
      document.body.appendChild(mapEl);

      await mount(
        React.createElement(ParcelHoverTooltip, {
          feature: {
            lngLat: { x: 100, y: 200 },
            properties: {
              ERF_NMBR: '7777',
              ALLOTMENT_AREA: 'Oranjezicht',
              ZONING: 'GR2',
              VALUATION: 6_200_000,
              SHAPE_AREA: 480,
            },
          },
        })
      );
      assert.match(
        positioner.style.transform,
        /^translate3d\(398px,\s*146px,\s*0(?:px)?\)$/,
        'tooltip translates canvas-relative point by #unified-map-wrapper left/top offset'
      );

      const text = container.textContent || '';
      assert.ok(text.includes('Erf 7777'), 'tooltip displays override feature erf number');
      assert.ok(text.includes('Oranjezicht'), 'tooltip displays override feature suburb');
      assert.ok(!text.includes('Erf 1111'), 'tooltip does not render store parcel when feature prop is supplied');

      // Explicit feature={null} returns null even when store has an active hovered parcel
      await mount(React.createElement(ParcelHoverTooltip, { feature: null }));
      assert.strictEqual(
        container.querySelector('[data-testid="parcel-hover-tooltip-positioner"]'),
        null,
        'explicit feature={null} unmounts positioner wrapper'
      );
    });
  });
});

describe('camera drift guard & post-pan drift suppression', () => {
  const initial: CameraViewState = {
    longitude: 18.4241,
    latitude: -33.9249,
    zoom: 14,
    pitch: 0,
    bearing: 0,
  };

  it('respects exact drift thresholds for lat, lng, zoom, pitch, and bearing', () => {
    // Exactly at or within thresholds -> false
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, {
        ...initial,
        latitude: initial.latitude + CAMERA_DRIFT_THRESHOLDS.latitude * 0.5,
        longitude: initial.longitude - CAMERA_DRIFT_THRESHOLDS.longitude * 0.5,
        zoom: initial.zoom + CAMERA_DRIFT_THRESHOLDS.zoom * 0.5,
        pitch: initial.pitch + CAMERA_DRIFT_THRESHOLDS.pitch * 0.5,
        bearing: initial.bearing - CAMERA_DRIFT_THRESHOLDS.bearing * 0.5,
      }),
      false
    );

    // Exceeding latitude threshold -> true
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, { ...initial, latitude: initial.latitude + 0.00011 }),
      true
    );
    // Exceeding longitude threshold -> true
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, { ...initial, longitude: initial.longitude - 0.00011 }),
      true
    );
    // Exceeding zoom threshold -> true
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, { ...initial, zoom: initial.zoom + 0.0011 }),
      true
    );
    // Exceeding pitch/bearing threshold -> true
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, { ...initial, pitch: initial.pitch + 0.11 }),
      true
    );
    assert.strictEqual(
      exceedsCameraDriftThreshold(initial, { ...initial, bearing: initial.bearing + 0.11 }),
      true
    );

    // reconcileCameraViewState preserves object identity when within drift
    const drifty = { ...initial, latitude: initial.latitude + 0.00002 };
    assert.strictEqual(reconcileCameraViewState(initial, drifty), initial);
    const panned = { ...initial, latitude: initial.latitude + 0.01 };
    assert.strictEqual(reconcileCameraViewState(initial, panned), panned);
  });

  it('suppresses all post-pan sub-pixel drift updates across multiple pans (vs stale closure)', async () => {
    await withDom(async ({ mount }) => {
      // --- 1. Baseline stale-closure harness (reproduces pre-fix bug) ---
      let staleSetViewStateCalls = 0;
      let fireStaleMoveEnd: ((vs: CameraViewState) => void) | null = null;

      const StaleDriftHarness = () => {
        const [viewState, setViewState] = useState<CameraViewState>(initial);
        const onMoveEnd = useCallback((next: CameraViewState) => {
          // Stale closure captures mount-time `viewState`
          if (exceedsCameraDriftThreshold(viewState, next)) {
            staleSetViewStateCalls += 1;
            setViewState(next);
          }
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);
        fireStaleMoveEnd = onMoveEnd;
        return React.createElement('div', null, `${viewState.latitude}`);
      };

      await mount(React.createElement(StaleDriftHarness));

      // --- 2. Fixed harness (committedViewStateRef + reconcileCameraViewState) ---
      let fixedRenders = 0;
      let fixedSetViewStateCalls = 0;
      let fireFixedMoveEnd: ((vs: CameraViewState) => void) | null = null;

      const FixedDriftHarness = () => {
        fixedRenders += 1;
        const [viewState, setViewState] = useState<CameraViewState>(initial);
        const committedViewStateRef = useRef(viewState);
        useEffect(() => {
          committedViewStateRef.current = viewState;
        }, [viewState]);

        const onMoveEnd = useCallback((next: CameraViewState) => {
          if (exceedsCameraDriftThreshold(committedViewStateRef.current, next)) {
            committedViewStateRef.current = next;
            fixedSetViewStateCalls += 1;
            setViewState((cur) => reconcileCameraViewState(cur, next));
          }
        }, []);
        fireFixedMoveEnd = onMoveEnd;
        return React.createElement('div', null, `${viewState.latitude}`);
      };

      // First run stale harness: 3 pans + 5 sub-pixel drift events after each pan
      const panTargets: CameraViewState[] = [
        { ...initial, longitude: 18.435, latitude: -33.935, zoom: 15 },
        { ...initial, longitude: 18.455, latitude: -33.955, zoom: 16 },
        { ...initial, longitude: 18.475, latitude: -33.975, zoom: 15.5 },
      ];

      for (const target of panTargets) {
        await act(async () => {
          fireStaleMoveEnd?.(target);
        });
        for (let d = 1; d <= 5; d++) {
          await act(async () => {
            fireStaleMoveEnd?.({
              ...target,
              latitude: target.latitude + d * 0.00001,
              longitude: target.longitude - d * 0.00001,
              zoom: target.zoom + d * 0.0001,
            });
          });
        }
      }
      // Stale closure fires on all 3 pans PLUS all 15 post-pan drift events = 18 calls!
      assert.strictEqual(staleSetViewStateCalls, 18, 'stale closure fails to suppress post-pan drift');

      // Now run fixed harness with the exact same 3 pans + 15 post-pan drift events
      await mount(React.createElement(FixedDriftHarness));
      assert.strictEqual(fixedRenders, 1);

      for (const target of panTargets) {
        await act(async () => {
          fireFixedMoveEnd?.(target);
        });
        for (let d = 1; d <= 5; d++) {
          await act(async () => {
            fireFixedMoveEnd?.({
              ...target,
              latitude: target.latitude + d * 0.00001,
              longitude: target.longitude - d * 0.00001,
              zoom: target.zoom + d * 0.0001,
            });
          });
        }
      }

      // Fixed guard commits ONLY the 3 real pans and skips ALL 15 sub-pixel drift events!
      assert.strictEqual(fixedSetViewStateCalls, 3, 'fixed drift guard calls setViewState only for real pans');
      assert.strictEqual(fixedRenders, 4, '1 initial mount + 3 genuine pans = 4 total renders (0 drift renders)');
    });
  });
});

describe('MapPage.tsx static regression guard', () => {
  const mapPagePath = path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx');
  const mapPageSrc = fs.readFileSync(mapPagePath, 'utf8');

  it('does not subscribe to hover state inside MapPage', () => {
    assert.ok(
      !mapPageSrc.includes('useHoveredFeatureSelector'),
      'MapPage must not subscribe to useHoveredFeatureSelector'
    );
    assert.ok(
      !mapPageSrc.includes('useHoveredParcelSelector'),
      'MapPage must not subscribe to useHoveredParcelSelector'
    );
    assert.ok(
      !mapPageSrc.includes('hoveredParcel, setHoveredParcel'),
      'MapPage must not destructure hoveredParcel from useParcelSelection'
    );
    assert.ok(
      !mapPageSrc.includes('hoveredFeature, setHoveredFeature'),
      'MapPage must not destructure hoveredFeature from useParcelSelection'
    );
    assert.ok(
      mapPageSrc.includes('<ParcelHoverHighlightLayer'),
      'MapPage must render ParcelHoverHighlightLayer leaf component'
    );
    assert.ok(
      mapPageSrc.includes('useMapHoverStore.getState()'),
      'MapPage must write hover state imperatively via useMapHoverStore.getState()'
    );
  });

  it('uses camera drift guard helpers instead of stale mount-time viewState closures', () => {
    assert.ok(
      !mapPageSrc.includes('const cur = viewState;'),
      'MapPage must not capture stale mount-time viewState inside onMove/onMoveEnd'
    );
    assert.ok(
      mapPageSrc.includes('exceedsCameraDriftThreshold(committedViewStateRef.current, next)'),
      'MapPage must compare incoming camera state against committedViewStateRef.current'
    );
    assert.ok(
      mapPageSrc.includes('reconcileCameraViewState(cur, next)'),
      'MapPage must commit viewState through reconcileCameraViewState functional updater'
    );
  });

  it('uses shared overlay positioning helper for draw hint and context menu with 44px touch targets and static Disc3 icon', () => {
    assert.ok(
      mapPageSrc.includes('from "@/components/map/mapOverlayPosition"'),
      'MapPage must import shared mapOverlayPosition helper'
    );
    assert.ok(
      mapPageSrc.includes('overlaySize: DRAW_HINT_SIZE'),
      'MapPage draw-mode cursor hint must clamp via computeClampedOverlayPosition'
    );
    assert.ok(
      mapPageSrc.includes('overlaySize: CONTEXT_MENU_SIZE'),
      'MapPage right-click context menu must translate & clamp via computeClampedOverlayPosition'
    );
    const contextMenuSectionStart = mapPageSrc.indexOf('key="custom-context-menu"');
    const contextMenuSectionEnd = mapPageSrc.indexOf('Real-Time Context Menu Success Toast Notification');
    assert.ok(contextMenuSectionStart !== -1 && contextMenuSectionEnd > contextMenuSectionStart);
    const contextMenuSection = mapPageSrc.slice(contextMenuSectionStart, contextMenuSectionEnd);
    const touchTargetButtons = contextMenuSection.match(/min-h-\[44px\]/g) ?? [];
    assert.strictEqual(
      touchTargetButtons.length,
      4,
      'all four context menu action buttons must enforce min-h-[44px] touch target height'
    );
    assert.ok(
      !contextMenuSection.includes('animate-spin'),
      'Start Radius Search Disc3 icon must not use idle animate-spin'
    );
  });
});
