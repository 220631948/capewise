/**
 * ============================================================
 * FILE: src/components/map/__tests__/SectionalUnitsLayer.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SectionalUnitsLayer click handling, bubbling
 *   capewise:unit-selected dispatch, selectedUnitId paint highlight,
 *   MapLibre cluster leaf resolution, and stacked-unit picker popover.
 *
 * RESPONSIBILITIES:
 *   - Verify marker click calls onUnitSelect and dispatches a bubbling
 *     capewise:unit-selected CustomEvent that reaches window
 *   - Verify buildMarkerLayerPaint highlights selectedUnitId using
 *     readMapPaintTokens() tokens
 *   - Verify single-leaf cluster click resolves via getClusterLeaves
 *     without querying markers
 *   - Verify multi-unit separable cluster flies to getClusterExpansionZoom
 *   - Verify co-located / stacked cluster opens stacked-unit picker and
 *     clicking a unit in StackedUnitPickerCard selects it
 *   - Verify guards against unmounted sources and empty leaf arrays
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { MapMouseEvent } from 'react-map-gl/maplibre';
import {
  CAPEWISE_UNIT_SELECTED,
  SECTIONAL_UNITS_LAYER_IDS,
  areLeavesCoLocated,
  buildMarkerLayerPaint,
  createSectionalUnitsClickHandlers,
  StackedUnitPickerCard,
  type SectionalUnitsMapLike,
  type StackedUnitPickerState,
} from '../SectionalUnitsLayer';
import type { MapPaintTokens } from '../maplibreTokens';
import type { SectionalUnitRecord } from '@/types/sectionalTitle';

const UNIT_1: SectionalUnitRecord = {
  id: 'unit-1',
  schemeId: 'scheme-1',
  sectionNumber: 1,
  doorNumber: '101',
  floorAreaM2: 85,
  participationQuota: 0.25,
  floorLevel: '1',
  useType: 'residential',
  valuationZar: 1_200_000,
  exclusiveUseAreas: [],
  metadata: { center: [18.4241, -33.9249] },
};

const UNIT_2: SectionalUnitRecord = {
  id: 'unit-2',
  schemeId: 'scheme-1',
  sectionNumber: 2,
  doorNumber: '202',
  floorAreaM2: 92,
  participationQuota: 0.3,
  floorLevel: '2',
  useType: 'residential',
  valuationZar: 1_450_000,
  exclusiveUseAreas: [],
  metadata: { center: [18.4241, -33.9249] },
};

const UNIT_3: SectionalUnitRecord = {
  id: 'unit-3',
  schemeId: 'scheme-1',
  sectionNumber: 3,
  doorNumber: '303',
  floorAreaM2: 110,
  participationQuota: 0.45,
  floorLevel: '3',
  useType: 'residential',
  valuationZar: 1_900_000,
  exclusiveUseAreas: [],
  metadata: { center: [18.4265, -33.9261] },
};

function makeMouseEvent(lng = 18.4241, lat = -33.9249): MapMouseEvent {
  return {
    point: { x: 100, y: 120 },
    lngLat: { lng, lat },
  } as unknown as MapMouseEvent;
}

describe('SectionalUnitsLayer helpers and interactions', () => {
  it('buildMarkerLayerPaint highlights selectedUnitId using MapPaintTokens', () => {
    const tokens: MapPaintTokens = {
      fill: 'rgb(14, 152, 217)',
      line: 'rgb(3, 105, 161)',
      label: 'rgb(15, 23, 42)',
      halo: 'rgb(248, 250, 252)',
      accent: 'rgb(2, 132, 199)',
      accentStrong: 'rgb(12, 74, 110)',
    };

    const unselectedPaint = buildMarkerLayerPaint(tokens, null);
    assert.strictEqual(unselectedPaint['circle-color'], tokens.fill);
    assert.strictEqual(unselectedPaint['circle-radius'], 7);
    assert.strictEqual(unselectedPaint['circle-stroke-width'], 2);

    const selectedPaint = buildMarkerLayerPaint(tokens, 'unit-2');
    assert.deepStrictEqual(selectedPaint['circle-color'], [
      'case',
      ['==', ['to-string', ['get', 'id']], 'unit-2'],
      tokens.accentStrong,
      tokens.fill,
    ]);
    assert.deepStrictEqual(selectedPaint['circle-radius'], [
      'case',
      ['==', ['to-string', ['get', 'id']], 'unit-2'],
      10,
      7,
    ]);
    assert.deepStrictEqual(selectedPaint['circle-stroke-color'], [
      'case',
      ['==', ['to-string', ['get', 'id']], 'unit-2'],
      tokens.accent,
      tokens.halo,
    ]);
  });

  it('areLeavesCoLocated distinguishes stacked coordinates from separable coordinates', () => {
    assert.strictEqual(
      areLeavesCoLocated([
        [18.4241, -33.9249],
        [18.4241, -33.9249],
      ]),
      true,
    );
    assert.strictEqual(
      areLeavesCoLocated([
        [18.4241, -33.9249],
        [18.4265, -33.9261],
      ]),
      false,
    );
    assert.strictEqual(areLeavesCoLocated([[18.4241, -33.9249]]), false);
  });

  it('marker click calls onUnitSelect and dispatches a bubbling capewise:unit-selected event to window', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="map"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const prevCustomEvent = globalThis.CustomEvent;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;

    try {
      const mapEl = dom.window.document.getElementById('map')!;
      const windowEvents: Array<{ unit: SectionalUnitRecord; lngLat: [number, number]; parentErfId?: string }> = [];
      dom.window.addEventListener(CAPEWISE_UNIT_SELECTED, (ev: Event) => {
        windowEvents.push((ev as CustomEvent).detail);
      });

      const selectedCalls: Array<[SectionalUnitRecord, [number, number]]> = [];
      let pickerClosed = false;

      const mapInstance: SectionalUnitsMapLike = {
        queryRenderedFeatures: (_pt, opts) => {
          if (opts?.layers?.includes(SECTIONAL_UNITS_LAYER_IDS.markers)) {
            return [
              {
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { id: 'unit-1', sectionNumber: 1, index: 0 },
              },
            ];
          }
          return [];
        },
        getContainer: () => mapEl,
        getZoom: () => 17,
        flyTo: () => {},
        on: () => {},
        off: () => {},
      };

      const { handleMarkerClick } = createSectionalUnitsClickHandlers({
        mapInstance,
        units: [UNIT_1, UNIT_2],
        parentErfId: 'erf-1029',
        onUnitSelect: (u, ll) => selectedCalls.push([u, ll]),
        onOpenStackedPicker: () => {},
        onCloseStackedPicker: () => {
          pickerClosed = true;
        },
      });

      handleMarkerClick(makeMouseEvent(18.4241, -33.9249));

      assert.strictEqual(pickerClosed, true);
      assert.strictEqual(selectedCalls.length, 1);
      assert.strictEqual(selectedCalls[0][0].id, 'unit-1');
      assert.strictEqual(windowEvents.length, 1, 'event must bubble from map container to window');
      assert.strictEqual(windowEvents[0].unit.id, 'unit-1');
      assert.strictEqual(windowEvents[0].parentErfId, 'erf-1029');
    } finally {
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      dom.window.close();
    }
  });

  it('single-leaf cluster click resolves via getClusterLeaves and selects the unit directly', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="map"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const prevCustomEvent = globalThis.CustomEvent;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;

    try {
      const mapEl = dom.window.document.getElementById('map')!;
      const windowEvents: unknown[] = [];
      dom.window.addEventListener(CAPEWISE_UNIT_SELECTED, (ev: Event) => {
        windowEvents.push((ev as CustomEvent).detail);
      });

      const selectedCalls: SectionalUnitRecord[] = [];
      let flyToCalled = false;
      let markersQueried = false;

      const mapInstance: SectionalUnitsMapLike = {
        queryRenderedFeatures: (_pt, opts) => {
          if (opts?.layers?.includes(SECTIONAL_UNITS_LAYER_IDS.markers)) {
            markersQueried = true;
            return [];
          }
          if (opts?.layers?.includes(SECTIONAL_UNITS_LAYER_IDS.clusters)) {
            return [
              {
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { cluster_id: 42, point_count: 1 },
              },
            ];
          }
          return [];
        },
        getSource: () => ({
          getClusterLeaves: async (clusterId: number) => {
            assert.strictEqual(clusterId, 42);
            return [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { id: 'unit-1' },
              },
            ];
          },
        }),
        getContainer: () => mapEl,
        getZoom: () => 14,
        flyTo: () => {
          flyToCalled = true;
        },
        on: () => {},
        off: () => {},
      };

      const { handleClusterClick } = createSectionalUnitsClickHandlers({
        mapInstance,
        units: [UNIT_1],
        parentErfId: 'erf-1029',
        onUnitSelect: (u) => selectedCalls.push(u),
        onOpenStackedPicker: () => {
          assert.fail('must not open stacked picker for single-leaf cluster');
        },
        onCloseStackedPicker: () => {},
      });

      await handleClusterClick(makeMouseEvent());

      assert.strictEqual(markersQueried, false, 'must not query markers layer from cluster zoom');
      assert.strictEqual(flyToCalled, false, 'single-leaf cluster should select directly without flyTo');
      assert.strictEqual(selectedCalls.length, 1);
      assert.strictEqual(selectedCalls[0].id, 'unit-1');
      assert.strictEqual(windowEvents.length, 1);
    } finally {
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      dom.window.close();
    }
  });

  it('multi-unit separable cluster click flies to getClusterExpansionZoom', async () => {
    const flyToCalls: Array<{ center: [number, number]; zoom: number; duration?: number }> = [];
    let pickerOpened = false;

    const mapInstance: SectionalUnitsMapLike = {
      queryRenderedFeatures: () => [
        {
          geometry: { type: 'Point', coordinates: [18.4253, -33.9255] },
          properties: { cluster_id: 7, point_count: 2 },
        },
      ],
      getSource: () => ({
        getClusterLeaves: async () => [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: { id: 'unit-1' },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4265, -33.9261] },
            properties: { id: 'unit-3' },
          },
        ],
        getClusterExpansionZoom: async (clusterId: number) => {
          assert.strictEqual(clusterId, 7);
          return 16.5;
        },
      }),
      getContainer: () => new EventTarget(),
      getZoom: () => 13,
      flyTo: (opts) => flyToCalls.push(opts),
      on: () => {},
      off: () => {},
    };

    const { handleClusterClick } = createSectionalUnitsClickHandlers({
      mapInstance,
      units: [UNIT_1, UNIT_3],
      onOpenStackedPicker: () => {
        pickerOpened = true;
      },
      onCloseStackedPicker: () => {},
    });

    await handleClusterClick(makeMouseEvent(18.4253, -33.9255));

    assert.strictEqual(pickerOpened, false, 'separable cluster should zoom instead of opening picker');
    assert.strictEqual(flyToCalls.length, 1);
    assert.deepStrictEqual(flyToCalls[0].center, [18.4253, -33.9255]);
    assert.strictEqual(flyToCalls[0].zoom, 16.5);
  });

  it('co-located stacked cluster click opens stacked-unit picker without flying', async () => {
    let openedPicker: StackedUnitPickerState | null = null;
    let flyToCalled = false;

    const mapInstance: SectionalUnitsMapLike = {
      queryRenderedFeatures: () => [
        {
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { cluster_id: 99, point_count: 2 },
        },
      ],
      getSource: () => ({
        getClusterLeaves: async () => [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: { id: 'unit-1' },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: { id: 'unit-2' },
          },
        ],
        getClusterExpansionZoom: async () => 18,
      }),
      getContainer: () => new EventTarget(),
      getZoom: () => 14,
      flyTo: () => {
        flyToCalled = true;
      },
      on: () => {},
      off: () => {},
    };

    const { handleClusterClick } = createSectionalUnitsClickHandlers({
      mapInstance,
      units: [UNIT_1, UNIT_2],
      onOpenStackedPicker: (picker) => {
        openedPicker = picker;
      },
      onCloseStackedPicker: () => {},
    });

    await handleClusterClick(makeMouseEvent());

    assert.strictEqual(flyToCalled, false, 'co-located stacked units should open picker immediately');
    assert.ok(openedPicker !== null, 'stacked picker state must be populated');
    assert.deepStrictEqual(
      (openedPicker as StackedUnitPickerState).units.map((u) => u.id),
      ['unit-1', 'unit-2'],
    );
  });

  it('guards safely when source is unmounted or getClusterLeaves returns empty', async () => {
    let pickerOpened = false;
    let unitSelected = false;

    const mapWithEmptyLeaves: SectionalUnitsMapLike = {
      queryRenderedFeatures: () => [
        {
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { cluster_id: 10, point_count: 1 },
        },
      ],
      getSource: () => ({
        getClusterLeaves: async () => [],
      }),
      getContainer: () => new EventTarget(),
      getZoom: () => 14,
      flyTo: () => {},
      on: () => {},
      off: () => {},
    };

    const handlers1 = createSectionalUnitsClickHandlers({
      mapInstance: mapWithEmptyLeaves,
      units: [UNIT_1],
      onUnitSelect: () => {
        unitSelected = true;
      },
      onOpenStackedPicker: () => {
        pickerOpened = true;
      },
      onCloseStackedPicker: () => {},
    });

    await handlers1.handleClusterClick(makeMouseEvent());
    assert.strictEqual(unitSelected, false);
    assert.strictEqual(pickerOpened, false);

    // Unmounted source returns undefined
    const mapWithoutSource: SectionalUnitsMapLike = {
      ...mapWithEmptyLeaves,
      getSource: () => undefined,
    };

    const handlers2 = createSectionalUnitsClickHandlers({
      mapInstance: mapWithoutSource,
      units: [UNIT_1],
      onUnitSelect: () => {
        unitSelected = true;
      },
      onOpenStackedPicker: () => {
        pickerOpened = true;
      },
      onCloseStackedPicker: () => {},
    });

    await handlers2.handleClusterClick(makeMouseEvent());
    assert.strictEqual(unitSelected, false);
    assert.strictEqual(pickerOpened, false);
  });

  it('StackedUnitPickerCard renders stacked units sorted by sectionNumber and selects on click', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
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

    const picked: SectionalUnitRecord[] = [];
    let closed = false;

    try {
      await act(async () => {
        root.render(
          React.createElement(StackedUnitPickerCard, {
            units: [UNIT_2, UNIT_1],
            selectedUnitId: 'unit-2',
            onSelect: (u) => picked.push(u),
            onClose: () => {
              closed = true;
            },
          }),
        );
      });

      const buttons = Array.from(container.querySelectorAll('ul button')) as HTMLButtonElement[];
      assert.strictEqual(buttons.length, 2);
      assert.ok(buttons[0].textContent?.includes('Section 1'), 'must sort units by sectionNumber');
      assert.ok(buttons[1].textContent?.includes('Section 2'));
      assert.strictEqual(buttons[1].getAttribute('aria-pressed'), 'true');

      await act(async () => {
        buttons[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.strictEqual(picked.length, 1);
      assert.strictEqual(picked[0].id, 'unit-1');

      const closeBtn = container.querySelector('button[aria-label="Close unit picker"]') as HTMLButtonElement;
      assert.ok(closeBtn, 'close button must have accessible label');
      await act(async () => {
        closeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.strictEqual(closed, true);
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
