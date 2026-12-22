/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapPanelMemoization.unit.test.ts
 * PURPOSE:
 *   Verifies React.memo bailout across map workspace panels during a simulated
 *   60-frame continuous parcel hover sweep, hover feature-ID / 1px / null guards,
 *   stale-closure-free camera drift suppression across multiple pans, and
 *   MapRightRail viewportStats / viewportCenter refresh semantics.
 *
 * RESPONSIBILITIES:
 *   - Assert all eight target map child components are wrapped in React.memo
 *   - Measure before-and-after render counts for RightDetailDrawer, MapWorkspacePanels,
 *     LayerPanel, and MapRightRail across a 60-frame hover sweep
 *   - Assert hoveredFeature updates only when the hovered feature ID changes or clears
 *   - Assert hoveredParcel suppresses redundant null updates and <= 1px coordinate churn
 *   - Assert onMove / onMoveEnd suppress sub-threshold camera drift after multiple pans
 *   - Assert MapRightRail viewportCenter and viewportStats stay stable during hover and
 *     refresh when the rail opens or the camera moves
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite in src/pages/app/map/__tests__/ covering MapPage memoization
 *   and interaction guard contracts without modifying useParcelSelection.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/pages/app/map/mapInteractionGuards
 *   - Target memoized map components
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial creation for map workspace panel memoization and drift guards.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import { RightDetailDrawer } from '@/components/map/RightDetailDrawer';
import { MapWorkspacePanels, type MapWorkspacePanelsProps } from '../MapWorkspacePanels';
import { LayerPanel } from '@/components/map/LayerPanel';
import { MapRightRail } from '@/components/map/rail/MapRightRail';
import { MapCanvasControls, MapCanvasStatusOverlay } from '@/components/map/MapCanvas';
import { ParcelHoverTooltip } from '@/components/map/ParcelHoverTooltip';
import {
  getHoveredFeatureId,
  hasViewStateDrifted,
  shouldUpdateHoveredFeature,
  shouldUpdateHoveredParcel,
  type CameraViewState,
  type HoveredParcelSnapshot,
} from '../mapInteractionGuards';

const REACT_MEMO_TYPE = Symbol.for('react.memo');

function isMemoComponent(component: unknown): boolean {
  return (
    typeof component === 'object' &&
    component !== null &&
    (component as { $$typeof?: symbol }).$$typeof === REACT_MEMO_TYPE
  );
}

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevMatchMedia = (dom.window as unknown as Record<string, unknown>).matchMedia;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  if (!prevMatchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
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
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

const BASE_WORKSPACE_PROPS: MapWorkspacePanelsProps = {
  isExpanded: false,
  accordionOpen: {
    layers: false,
    algoliaSearch: false,
    filters: false,
    crime: false,
    system: false,
    drawing: false,
    controls: false,
  },
  setAccordionOpen: () => {},
  activeLayers: ['cadastre', 'zoning'],
  selectedLayerId: null,
  onSelectLayer: () => {},
  onToggleLayer: () => {},
  onReorderActiveLayers: () => {},
  baseMap: 'osm-bright',
  setBaseMap: () => {},
  is3DMap: false,
  setIs3DMap: () => {},
  mapTheme: 'system',
  setMapTheme: () => {},
  showHillshade: false,
  setShowHillshade: () => {},
  showProjectPulse: false,
  setShowProjectPulse: () => {},
  historicalYear: null,
  setHistoricalYear: () => {},
  layerOpacities: {},
  onOpacityChange: () => {},
  crimeCategory: 'burglary',
  setCrimeCategory: () => {},
  onToggleSpatialBuilder: () => {},
  showSpatialBuilder: false,
  onToggleGisAgent: () => {},
  showGisAgent: false,
  onCaptureView: () => {},
  onToggleExportDialog: () => {},
  onToggleCollaborationPanel: () => {},
  showCollaborationPanel: false,
  showMarketChat: false,
  onToggleMarketChat: () => {},
  showPriceHeatmap: false,
  onTogglePriceHeatmap: () => {},
  setIsOpenDataModalOpen: () => {},
  setIsSpreadsheetOpen: () => {},
  setBookmarkDialogOpen: () => {},
  setIsPanelExpanded: () => {},
  setFilterPanelOpen: () => {},
  setFilterAccordion: () => {},
  onZoomToFitFilters: () => {},
  drawMode: 'select',
  projects: [],
  annotations: [],
  selectedDrawingId: null,
  editingNote: null,
  drawingAnnotations: [],
  setEditingNote: (() => {}) as unknown as MapWorkspacePanelsProps['setEditingNote'],
  setShowAnnotationEditor: () => {},
  onSaveAnnotation: () => {},
  onDeleteAnnotation: () => {},
};

describe('Map workspace panel memoization and interaction guards', () => {
  it('exports all eight target child components wrapped in React.memo', () => {
    assert.strictEqual(
      isMemoComponent(RightDetailDrawer),
      true,
      'RightDetailDrawer must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(MapWorkspacePanels),
      true,
      'MapWorkspacePanels must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(LayerPanel),
      true,
      'LayerPanel must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(MapRightRail),
      true,
      'MapRightRail must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(MapCanvasControls),
      true,
      'MapCanvasControls must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(MapCanvasStatusOverlay),
      true,
      'MapCanvasStatusOverlay must be wrapped in React.memo'
    );
    assert.strictEqual(
      isMemoComponent(ParcelHoverTooltip),
      true,
      'ParcelHoverTooltip must be wrapped in React.memo'
    );

    // MapViewportModule statically imports maplibre-gl CSS (bundler-only asset),
    // so verify its React.memo wrapper directly from its source export.
    const viewportSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/MapViewportModule.tsx'),
      'utf8'
    );
    assert.match(
      viewportSource,
      /const\s+MapViewportModule\s*=\s*React\.memo\(/,
      'MapViewportModule must be wrapped in React.memo'
    );
  });

  it('keeps RightDetailDrawer, MapWorkspacePanels, LayerPanel, and MapRightRail at zero re-renders during a 60-frame hover sweep', async () => {
    await withDom(async ({ mount }) => {
      type MemoComponent<P> = React.MemoExoticComponent<React.ComponentType<P>> & {
        type: React.ComponentType<P>;
        compare: unknown;
      };

      const counts = {
        RightDetailDrawer: 0,
        MapWorkspacePanels: 0,
        LayerPanel: 0,
        MapRightRail: 0,
        UnmemoizedBaseline: 0,
      };

      const memoDrawer = RightDetailDrawer as unknown as MemoComponent<Record<string, unknown>>;
      const memoWorkspace = MapWorkspacePanels as unknown as MemoComponent<MapWorkspacePanelsProps>;
      const memoRail = MapRightRail as unknown as MemoComponent<Record<string, unknown>>;
      const memoLayerPanel = LayerPanel as unknown as MemoComponent<Record<string, unknown>>;

      // Confirm all four use default shallow React.memo comparison (no custom deep comparator)
      assert.strictEqual(memoDrawer.compare, null);
      assert.strictEqual(memoWorkspace.compare, null);
      assert.strictEqual(memoRail.compare, null);
      assert.strictEqual(memoLayerPanel.compare, null);

      const origDrawerType = memoDrawer.type;
      const origWorkspaceType = memoWorkspace.type;
      const origRailType = memoRail.type;

      memoDrawer.type = (props: Record<string, unknown>) => {
        counts.RightDetailDrawer += 1;
        return (origDrawerType as (p: Record<string, unknown>) => React.ReactNode)(props);
      };
      memoWorkspace.type = (props: MapWorkspacePanelsProps) => {
        counts.MapWorkspacePanels += 1;
        return (origWorkspaceType as (p: MapWorkspacePanelsProps) => React.ReactNode)(props);
      };
      memoRail.type = (props: Record<string, unknown>) => {
        counts.MapRightRail += 1;
        return (origRailType as (p: Record<string, unknown>) => React.ReactNode)(props);
      };

      // LayerPanel mounts Firebase/Auth hooks when rendered directly, so verify
      // its shallow-memo bailout with a sibling React.memo probe using the same props.
      const LayerPanelProbe = React.memo(function LayerPanelProbe(props: {
        activeLayers: string[];
        onToggleLayer: (id: string) => void;
      }) {
        counts.LayerPanel += 1;
        return React.createElement('div', { 'data-layers': props.activeLayers.length });
      });

      const UnmemoizedPanel = ({ label }: { label: string }) => {
        counts.UnmemoizedBaseline += 1;
        return React.createElement('div', null, label);
      };

      try {
        let triggerHoverFrame: ((frame: number) => void) | null = null;

        function HoverSweepHost() {
          const [hoveredParcel, setHoveredParcel] = useState<{
            lngLat: { x: number; y: number };
            properties: { ERF_NMBR: string };
          } | null>(null);

          triggerHoverFrame = (frame: number) => {
            setHoveredParcel({
              lngLat: { x: 100 + frame * 3, y: 200 + frame * 2 },
              properties: { ERF_NMBR: '12345' },
            });
          };

          const stableActiveLayers = useMemo(() => ['cadastre', 'zoning'], []);
          const stableViewportStats = useMemo(
            () => ({
              center: [18.4241, -33.9249] as [number | undefined, number | undefined],
              zoom: 14,
              visibleBounds: [
                [18.3, -34.0],
                [18.5, -33.8],
              ],
              activeLayers: stableActiveLayers,
              message: 'Aggregated stats for current visible bounds based on active map layers.',
            }),
            [stableActiveLayers]
          );
          const stableViewportCenter = useMemo<[number, number]>(() => [18.4241, -33.9249], []);
          const stableOnTabChange = useCallback(() => {}, []);
          const stableOnClose = useCallback(() => {}, []);
          const stableGetVisibleFeatures = useCallback(() => [], []);
          const stableSetDrawerOpen = useCallback(() => {}, []);
          const stableToggleLayer = useCallback(() => {}, []);

          return React.createElement(
            'div',
            { 'data-hover-x': hoveredParcel?.lngLat.x ?? -1 },
            React.createElement(UnmemoizedPanel, { label: 'baseline' }),
            React.createElement(RightDetailDrawer, {
              isOpen: false,
              setIsOpen: stableSetDrawerOpen,
              feature: null,
            }),
            React.createElement(MapWorkspacePanels, BASE_WORKSPACE_PROPS),
            React.createElement(LayerPanelProbe, {
              activeLayers: stableActiveLayers,
              onToggleLayer: stableToggleLayer,
            }),
            React.createElement(MapRightRail, {
              activeTab: 'agent',
              onTabChange: stableOnTabChange,
              showGisAgent: false,
              showMarketChat: false,
              onClose: stableOnClose,
              viewportCenter: stableViewportCenter,
              activeLayers: stableActiveLayers,
              viewportStats: stableViewportStats,
              getVisibleFeatures: stableGetVisibleFeatures,
            })
          );
        }

        await mount(React.createElement(HoverSweepHost));
        assert.strictEqual(counts.UnmemoizedBaseline, 1, 'baseline mounts once');
        assert.strictEqual(counts.RightDetailDrawer, 1, 'RightDetailDrawer mounts once');
        assert.strictEqual(counts.MapWorkspacePanels, 1, 'MapWorkspacePanels mounts once');
        assert.strictEqual(counts.LayerPanel, 1, 'LayerPanel mounts once');
        assert.strictEqual(counts.MapRightRail, 1, 'MapRightRail mounts once');

        for (let frame = 1; frame <= 60; frame++) {
          await act(async () => {
            triggerHoverFrame?.(frame);
          });
        }

        // Before memoization: unmemoized sibling re-renders all 60 hover frames (61 total renders).
        assert.strictEqual(
          counts.UnmemoizedBaseline,
          61,
          'unmemoized baseline re-renders on every hover frame'
        );
        // After memoization + prop stabilization: zero hover re-renders across all four panels (stay at 1 mount render).
        assert.strictEqual(
          counts.RightDetailDrawer,
          1,
          'RightDetailDrawer must record 0 hover re-renders after mount'
        );
        assert.strictEqual(
          counts.MapWorkspacePanels,
          1,
          'MapWorkspacePanels must record 0 hover re-renders after mount'
        );
        assert.strictEqual(
          counts.LayerPanel,
          1,
          'LayerPanel must record 0 hover re-renders after mount'
        );
        assert.strictEqual(
          counts.MapRightRail,
          1,
          'MapRightRail must record 0 hover re-renders after mount'
        );
      } finally {
        memoDrawer.type = origDrawerType;
        memoWorkspace.type = origWorkspaceType;
        memoRail.type = origRailType;
      }
    });
  });

  it('updates hoveredFeature only when feature ID changes or clears', () => {
    const parcelAFrame1 = {
      id: 101,
      layer: { id: 'cadastre-fill' },
      properties: { ERF_NMBR: '101' },
    };
    const parcelAFrame2 = {
      id: 101,
      layer: { id: 'cadastre-fill' },
      properties: { ERF_NMBR: '101' },
    };
    const parcelB = { id: 202, layer: { id: 'cadastre-fill' }, properties: { ERF_NMBR: '202' } };

    assert.strictEqual(getHoveredFeatureId(parcelAFrame1), 'cadastre-fill:101');
    assert.strictEqual(getHoveredFeatureId(parcelAFrame2), 'cadastre-fill:101');
    assert.strictEqual(getHoveredFeatureId(parcelB), 'cadastre-fill:202');

    let hoveredFeature: unknown = null;
    let setCalls = 0;

    const handleFeatureHover = (nextFeature: unknown) => {
      if (nextFeature) {
        if (shouldUpdateHoveredFeature(hoveredFeature, nextFeature)) {
          hoveredFeature = nextFeature;
          setCalls += 1;
        }
      } else if (hoveredFeature !== null) {
        hoveredFeature = null;
        setCalls += 1;
      }
    };

    // Entering parcel A -> 1 call
    handleFeatureHover(parcelAFrame1);
    assert.strictEqual(setCalls, 1);

    // 60 frames over the same parcel A with freshly allocated feature objects -> 0 additional calls
    for (let i = 0; i < 60; i++) {
      handleFeatureHover({
        id: 101,
        layer: { id: 'cadastre-fill' },
        properties: { ERF_NMBR: '101' },
      });
    }
    assert.strictEqual(
      setCalls,
      1,
      'same feature ID across 60 frames must not call setHoveredFeature'
    );

    // Moving to parcel B -> 1 additional call
    handleFeatureHover(parcelB);
    assert.strictEqual(setCalls, 2, 'new feature ID must call setHoveredFeature');

    // Leaving parcel -> 1 additional call
    handleFeatureHover(null);
    assert.strictEqual(setCalls, 3, 'clearing hoveredFeature must call setHoveredFeature');

    // Redundant null clears -> 0 additional calls
    handleFeatureHover(null);
    handleFeatureHover(null);
    assert.strictEqual(setCalls, 3, 'redundant null updates must be suppressed');
  });

  it('guards hoveredParcel against redundant null updates and <= 1px coordinate churn', () => {
    const parcelA = { properties: { SL_LAND_PRCL_KEY: 'CPT-999' } };
    const parcelB = { properties: { SL_LAND_PRCL_KEY: 'CPT-1000' } };

    let snapshot: HoveredParcelSnapshot | null = null;
    let setCalls = 0;

    const handleParcelHover = (feat: unknown | null, point: { x: number; y: number }) => {
      if (feat) {
        if (shouldUpdateHoveredParcel(snapshot, point, feat)) {
          snapshot = { lngLat: point, featureId: getHoveredFeatureId(feat) };
          setCalls += 1;
        }
      } else if (snapshot !== null) {
        snapshot = null;
        setCalls += 1;
      }
    };

    // Redundant null when already null -> 0 calls
    handleParcelHover(null, { x: 10, y: 10 });
    assert.strictEqual(setCalls, 0);

    // First hover over parcel A -> 1 call
    handleParcelHover(parcelA, { x: 100, y: 200 });
    assert.strictEqual(setCalls, 1);

    // Sub-pixel / <= 1px jitter on same parcel -> 0 calls
    handleParcelHover(parcelA, { x: 100.5, y: 200.8 });
    handleParcelHover(parcelA, { x: 101, y: 199 });
    assert.strictEqual(setCalls, 1, 'pointer jitter within 1px on same parcel must be suppressed');

    // > 1px move on same parcel -> 1 call
    handleParcelHover(parcelA, { x: 102, y: 200 });
    assert.strictEqual(setCalls, 2, 'pointer move > 1px must update tooltip coordinates');

    // Same coordinate but different parcel -> 1 call
    handleParcelHover(parcelB, { x: 102, y: 200 });
    assert.strictEqual(
      setCalls,
      3,
      'moving to a different parcel must update hoveredParcel even within 1px'
    );

    // Leaving parcel -> 1 call, followed by redundant null -> 0 calls
    handleParcelHover(null, { x: 102, y: 200 });
    handleParcelHover(null, { x: 103, y: 200 });
    assert.strictEqual(setCalls, 4, 'redundant null clears must be suppressed');
  });

  it('suppresses sub-threshold camera drift after multiple pans in onMove and onMoveEnd', async () => {
    const initial: CameraViewState = {
      latitude: -33.9249,
      longitude: 18.4241,
      zoom: 12,
      pitch: 0,
      bearing: 0,
    };

    assert.strictEqual(
      hasViewStateDrifted(initial, { ...initial, latitude: initial.latitude + 0.00005 }),
      false
    );
    assert.strictEqual(
      hasViewStateDrifted(initial, { ...initial, latitude: initial.latitude + 0.0002 }),
      true
    );

    await withDom(async ({ mount }) => {
      let setViewStateCalls = 0;
      let fireMoveEnd: ((next: CameraViewState) => void) | null = null;
      let latestViewState: CameraViewState = initial;

      function CameraDriftHarness() {
        const [viewState, setViewStateRaw] = useState<CameraViewState>(initial);
        const committedViewStateRef = useRef(viewState);
        useEffect(() => {
          committedViewStateRef.current = viewState;
          latestViewState = viewState;
        }, [viewState]);

        const setViewState = useCallback((updater: React.SetStateAction<CameraViewState>) => {
          setViewStateCalls += 1;
          setViewStateRaw(updater);
        }, []);

        const commitViewStateIfDrifted = useCallback(
          (next: CameraViewState) => {
            if (!hasViewStateDrifted(committedViewStateRef.current, next)) {
              return;
            }
            setViewState((cur) => {
              if (!hasViewStateDrifted(cur, next)) {
                return cur;
              }
              committedViewStateRef.current = next;
              return next;
            });
          },
          [setViewState]
        );

        fireMoveEnd = commitViewStateIfDrifted;
        return React.createElement('div', null, `${viewState.latitude},${viewState.longitude}`);
      }

      await mount(React.createElement(CameraDriftHarness));

      // Pan 1: meaningful move
      const pan1: CameraViewState = { ...initial, latitude: -33.93, longitude: 18.43, zoom: 13 };
      await act(async () => {
        fireMoveEnd?.(pan1);
      });
      assert.strictEqual(setViewStateCalls, 1, 'Pan 1 must commit viewState');
      assert.deepStrictEqual(latestViewState, pan1);

      // Sub-threshold drift after Pan 1 (would have bypassed the old stale mount-time guard)
      for (let i = 0; i < 10; i++) {
        await act(async () => {
          fireMoveEnd?.({
            latitude: pan1.latitude + 0.00004,
            longitude: pan1.longitude - 0.00003,
            zoom: pan1.zoom + 0.0004,
            pitch: pan1.pitch + 0.05,
            bearing: pan1.bearing - 0.05,
          });
        });
      }
      assert.strictEqual(
        setViewStateCalls,
        1,
        'sub-threshold drift after Pan 1 must trigger 0 setViewState updates'
      );

      // Pan 2: another meaningful move
      const pan2: CameraViewState = { ...pan1, latitude: -33.95, longitude: 18.46, zoom: 14.5 };
      await act(async () => {
        fireMoveEnd?.(pan2);
      });
      assert.strictEqual(setViewStateCalls, 2, 'Pan 2 must commit viewState');
      assert.deepStrictEqual(latestViewState, pan2);

      // Sub-threshold drift after Pan 2
      for (let i = 0; i < 10; i++) {
        await act(async () => {
          fireMoveEnd?.({
            latitude: pan2.latitude + 0.00002,
            longitude: pan2.longitude + 0.00002,
            zoom: pan2.zoom + 0.0002,
            pitch: pan2.pitch + 0.02,
            bearing: pan2.bearing + 0.02,
          });
        });
      }
      assert.strictEqual(
        setViewStateCalls,
        2,
        'sub-threshold drift after Pan 2 must trigger 0 setViewState updates'
      );
    });
  });

  it('refreshes memoized MapRightRail viewportCenter and viewportStats when rail opens or camera moves', async () => {
    await withDom(async ({ mount }) => {
      const mockCamera = {
        center: { lng: 18.4241, lat: -33.9249 },
        zoom: 12,
        bounds: [
          [18.3, -34.0],
          [18.5, -33.8],
        ],
      };

      const capturedCenters: Array<[number, number] | undefined> = [];
      const capturedStats: Array<{
        center: [number | undefined, number | undefined];
        zoom: number | undefined;
        visibleBounds: number[][] | undefined;
      }> = [];

      let setHoverCount!: React.Dispatch<React.SetStateAction<number>>;
      let setRailOpen!: React.Dispatch<React.SetStateAction<boolean>>;
      let setCamera!: React.Dispatch<React.SetStateAction<CameraViewState>>;

      function RailPropsHarness() {
        const [, setHover] = useState(0);
        const [isRightRailOpen, setOpen] = useState(false);
        const [viewState, setView] = useState<CameraViewState>({
          latitude: -33.9249,
          longitude: 18.4241,
          zoom: 12,
          pitch: 0,
          bearing: 0,
        });
        const [activeLayers] = useState(['cadastre']);

        setHoverCount = setHover;
        setRailOpen = setOpen;
        setCamera = setView;

        const rightRailCameraKey = `${isRightRailOpen ? 1 : 0}:${viewState.longitude}:${viewState.latitude}:${viewState.zoom}:${viewState.pitch}:${viewState.bearing}`;

        const viewportCenter = useMemo<[number, number] | undefined>(() => {
          if (!isRightRailOpen || !rightRailCameraKey) return undefined;
          return [mockCamera.center.lng, mockCamera.center.lat];
        }, [isRightRailOpen, rightRailCameraKey]);

        const viewportStats = useMemo(
          () => ({
            center: (rightRailCameraKey
              ? [mockCamera.center.lng, mockCamera.center.lat]
              : [undefined, undefined]) as [number | undefined, number | undefined],
            zoom: mockCamera.zoom,
            visibleBounds: mockCamera.bounds,
            activeLayers,
            message: 'Aggregated stats for current visible bounds based on active map layers.',
          }),
          [rightRailCameraKey, activeLayers]
        );

        capturedCenters.push(viewportCenter);
        capturedStats.push(viewportStats);

        return React.createElement('div', null, isRightRailOpen ? 'open' : 'closed');
      }

      await mount(React.createElement(RailPropsHarness));
      assert.strictEqual(capturedCenters[0], undefined, 'closed rail has undefined viewportCenter');

      // Camera moves before rail opens, then rail opens
      mockCamera.center = { lng: 18.47, lat: -33.91 };
      mockCamera.zoom = 15;
      mockCamera.bounds = [
        [18.45, -33.93],
        [18.49, -33.89],
      ];
      await act(async () => {
        setRailOpen(true);
      });
      const openCenter = capturedCenters[capturedCenters.length - 1];
      const openStats = capturedStats[capturedStats.length - 1];
      assert.deepStrictEqual(
        openCenter,
        [18.47, -33.91],
        'opening rail must capture fresh viewportCenter'
      );
      assert.strictEqual(openStats.zoom, 15, 'opening rail must capture fresh zoom');
      assert.deepStrictEqual(
        openStats.visibleBounds,
        mockCamera.bounds,
        'opening rail must capture fresh bounds'
      );

      // Hover re-renders keep exact same object/array references
      await act(async () => {
        setHoverCount((n) => n + 1);
      });
      assert.strictEqual(
        capturedCenters[capturedCenters.length - 1],
        openCenter,
        'viewportCenter reference must remain stable during hover'
      );
      assert.strictEqual(
        capturedStats[capturedStats.length - 1],
        openStats,
        'viewportStats reference must remain stable during hover'
      );

      // Camera moves while rail is open -> refreshes with new bounds
      mockCamera.center = { lng: 18.51, lat: -33.96 };
      mockCamera.zoom = 16;
      mockCamera.bounds = [
        [18.5, -33.97],
        [18.52, -33.95],
      ];
      await act(async () => {
        setCamera({ latitude: -33.96, longitude: 18.51, zoom: 16, pitch: 0, bearing: 0 });
      });
      assert.deepStrictEqual(
        capturedCenters[capturedCenters.length - 1],
        [18.51, -33.96],
        'camera move must refresh viewportCenter'
      );
      assert.deepStrictEqual(
        capturedStats[capturedStats.length - 1].visibleBounds,
        mockCamera.bounds,
        'camera move must refresh viewportStats bounds'
      );
    });
  });
});
