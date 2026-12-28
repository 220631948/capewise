/**
 * ============================================================
 * FILE: src/hooks/__tests__/use3dEnvelopeController.unit.test.ts
 * PURPOSE:
 *   Unit tests for use3dEnvelopeController, resolveDrawerCameraAction,
 *   resolveZoningEnvelopeFeatureCollection, and controlled heightMode
 *   wiring in Parcel3DMassingCard.
 *
 * RESPONSIBILITIES:
 *   - Verify canonical 'planning' tab tilts camera to 45 deg and 'environment'
 *     restores 2D pitch cleanly
 *   - Verify explicit toggle-off hides envelope in both 2D and 3D map modes
 *   - Verify heightMode ('wallPlate' vs 'roof') updates rendered extrusion height
 *   - Verify multi-parcel assembly overrides (maxHeightMeters, far, maxCoveragePercent)
 *     render even when a single parcel is selected
 *   - Verify Parcel3DMassingCard heightMode buttons propagate changes to controller
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/hooks/use3dEnvelopeController.ts and
 *   src/components/map/Parcel3DMassingCard.tsx.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, jsdom
 *   - @/hooks/use3dEnvelopeController
 *   - @/components/map/Parcel3DMassingCard
 *   - @/services/siteAssemblyService
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified 3D envelope controller verification.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  use3dEnvelopeController,
  resolveDrawerCameraAction,
  resolveZoningEnvelopeFeatureCollection,
} from '@/hooks/use3dEnvelopeController';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import { calculateScenarioBulk } from '@/services/siteAssemblyService';
import type { ParcelRecord } from '@/types/domain';
import type { AssembledParcel } from '@/types/siteAssembly';
import type { ErfRecord } from '@/types/spatial';

const SINGLE_PARCEL_GEOM: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.424, -33.925],
      [18.4243, -33.925],
      [18.4243, -33.9247],
      [18.424, -33.9247],
      [18.424, -33.925],
    ],
  ],
};

const ADJACENT_PARCEL_GEOM: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4243, -33.925],
      [18.4246, -33.925],
      [18.4246, -33.9247],
      [18.4243, -33.9247],
      [18.4243, -33.925],
    ],
  ],
};

const SAMPLE_SELECTED_ERF: ParcelRecord = {
  id: 'erf-101',
  erfNumber: '101',
  suburb: 'Sea Point',
  areaSqm: 600,
  zoning: 'SR1',
  geometry: SINGLE_PARCEL_GEOM,
} as ParcelRecord;

const SAMPLE_ASSEMBLED_PARCELS: AssembledParcel[] = [
  {
    id: 'erf-101',
    erfNumber: '101',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 4500000,
    geometry: { type: 'Feature', properties: {}, geometry: SINGLE_PARCEL_GEOM },
  },
  {
    id: 'erf-102',
    erfNumber: '102',
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 4700000,
    geometry: { type: 'Feature', properties: {}, geometry: ADJACENT_PARCEL_GEOM },
  },
];

async function withDom(
  fn: (ctx: { container: HTMLElement; mount: (element: React.ReactElement) => Promise<void> }) => Promise<void> | void,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/map',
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
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('use3dEnvelopeController & canonical drawer camera coordination', () => {
  it('tilts camera on canonical "planning" tab and resets pitch on "environment" tab', () => {
    assert.strictEqual(
      resolveDrawerCameraAction({
        drawerOpen: true,
        rightDrawerTab: 'planning',
        is3DMap: false,
        hasSelectedErf: true,
      }),
      'tilt-3d',
    );
    assert.strictEqual(
      resolveDrawerCameraAction({
        drawerOpen: true,
        rightDrawerTab: 'environment',
        is3DMap: false,
        hasSelectedErf: true,
      }),
      'reset-2d',
    );
    // Legacy aliases still normalize properly
    assert.strictEqual(
      resolveDrawerCameraAction({
        drawerOpen: true,
        rightDrawerTab: 'massing3d',
        is3DMap: false,
        hasSelectedErf: true,
      }),
      'tilt-3d',
    );
    assert.strictEqual(
      resolveDrawerCameraAction({
        drawerOpen: true,
        rightDrawerTab: 'env',
        is3DMap: false,
        hasSelectedErf: true,
      }),
      'reset-2d',
    );
    // In 3D map mode, switching to environment does not force 2D pitch reset
    assert.strictEqual(
      resolveDrawerCameraAction({
        drawerOpen: true,
        rightDrawerTab: 'environment',
        is3DMap: true,
        hasSelectedErf: true,
      }),
      'none',
    );
  });

  it('respects explicit user toggle-off even when is3DMap is true and planning tab is open', async () => {
    await withDom(async ({ mount }) => {
      let controller!: ReturnType<typeof use3dEnvelopeController>;

      const Harness = () => {
        controller = use3dEnvelopeController();
        return null;
      };

      await mount(React.createElement(Harness));

      // Opening 'planning' tab activates envelope
      await act(async () => {
        controller.syncEnvelopeContext({
          drawerOpen: true,
          rightDrawerTab: 'planning',
          is3DMap: true,
          selectedParcelKey: 'erf-101',
          hasAssembledParcels: false,
        });
      });
      assert.strictEqual(controller.envelopeVisible, true);

      // User explicitly toggles envelope OFF while still in 3D mode & planning tab
      await act(async () => {
        controller.toggleEnvelope(false, { source: 'single' });
      });
      assert.strictEqual(controller.envelopeVisible, false);

      // Re-syncing in 3D mode must NOT turn it back on
      await act(async () => {
        controller.syncEnvelopeContext({
          drawerOpen: true,
          rightDrawerTab: 'planning',
          is3DMap: true,
          selectedParcelKey: 'erf-101',
          hasAssembledParcels: false,
        });
      });
      assert.strictEqual(controller.envelopeVisible, false);

      const fc = resolveZoningEnvelopeFeatureCollection({
        envelopeVisible: controller.envelopeVisible,
        envelopeSource: controller.envelopeSource,
        heightMode: controller.heightMode,
        applySetbacks: controller.applySetbacks,
        selectedErf: SAMPLE_SELECTED_ERF,
        assembledParcels: [],
        envelopeScenario: controller.envelopeScenario,
        customOverrides: controller.customOverrides,
      });
      assert.strictEqual(fc, null, 'extrusion GeoJSON must be null when explicitly toggled off in 3D mode');
    });
  });

  it('updates rendered extrusion height when heightMode toggles between wallPlate and roof', () => {
    const wallPlateFc = resolveZoningEnvelopeFeatureCollection({
      envelopeVisible: true,
      envelopeSource: 'single',
      heightMode: 'wallPlate',
      applySetbacks: false,
      selectedErf: SAMPLE_SELECTED_ERF,
      assembledParcels: [],
      envelopeScenario: null,
      customOverrides: null,
    });
    const roofFc = resolveZoningEnvelopeFeatureCollection({
      envelopeVisible: true,
      envelopeSource: 'single',
      heightMode: 'roof',
      applySetbacks: false,
      selectedErf: SAMPLE_SELECTED_ERF,
      assembledParcels: [],
      envelopeScenario: null,
      customOverrides: null,
    });

    assert.ok(wallPlateFc && roofFc);
    assert.strictEqual(wallPlateFc.features[0].properties.height, 10.0);
    assert.strictEqual(roofFc.features[0].properties.height, 11.0);
  });

  it('renders multi-parcel assembly with custom height, FAR, and coverage overrides even while a single parcel is selected', async () => {
    await withDom(async ({ mount }) => {
      let controller!: ReturnType<typeof use3dEnvelopeController>;

      const Harness = () => {
        controller = use3dEnvelopeController();
        return null;
      };

      await mount(React.createElement(Harness));

      const customScenario = calculateScenarioBulk(1200, 'MU2', {
        maxHeightMeters: 33,
        far: 4.2,
        maxCoveragePercent: 60,
      });

      await act(async () => {
        controller.toggleEnvelope(true, {
          source: 'assembly',
          scenario: customScenario,
        });
      });

      assert.strictEqual(controller.envelopeVisible, true);
      assert.strictEqual(controller.envelopeSource, 'assembly');
      assert.deepStrictEqual(controller.customOverrides, {
        maxHeightMeters: 33,
        far: 4.2,
        maxCoveragePercent: 60,
      });

      const fc = resolveZoningEnvelopeFeatureCollection({
        envelopeVisible: controller.envelopeVisible,
        envelopeSource: controller.envelopeSource,
        heightMode: controller.heightMode,
        applySetbacks: true,
        selectedErf: SAMPLE_SELECTED_ERF, // single parcel IS selected!
        assembledParcels: SAMPLE_ASSEMBLED_PARCELS,
        envelopeScenario: controller.envelopeScenario,
        customOverrides: controller.customOverrides,
      });

      assert.ok(fc, 'assembly envelope must render even when selectedErf is present');
      assert.strictEqual(fc.features[0].properties.id, 'assembled-site');
      assert.strictEqual(fc.features[0].properties.height, 33);
      assert.strictEqual(fc.features[0].properties.floorFactor, 4.2);
      assert.strictEqual(fc.features[0].properties.maxCoveragePercent, 60);

      // Clearing assembly falls back envelopeSource to 'single'
      await act(async () => {
        controller.syncEnvelopeContext({
          drawerOpen: true,
          rightDrawerTab: 'planning',
          is3DMap: false,
          selectedParcelKey: 'erf-101',
          hasAssembledParcels: false,
        });
      });
      assert.strictEqual(controller.envelopeSource, 'single');
    });
  });

  it('Parcel3DMassingCard routes heightMode toggles to onHeightModeChange callback', async () => {
    await withDom(async ({ container, mount }) => {
      const changes: Array<'wallPlate' | 'roof'> = [];
      const erfFeature: ErfRecord = {
        id: 'erf-sr1',
        erfNumber: '101',
        areaSqm: 600,
        zoning: 'SR1',
        properties: {},
      } as ErfRecord;

      await mount(
        React.createElement(Parcel3DMassingCard, {
          feature: erfFeature,
          is3dEnvelopeActive: true,
          heightMode: 'wallPlate',
          onHeightModeChange: (mode) => changes.push(mode),
        }),
      );

      const buttons = Array.from(container.querySelectorAll('button'));
      const roofBtn = buttons.find((b) => b.textContent?.includes('Top of Roof'));
      assert.ok(roofBtn, 'Top of Roof button must render');

      await act(async () => {
        roofBtn.click();
      });

      assert.deepStrictEqual(changes, ['roof']);
    });
  });
});
