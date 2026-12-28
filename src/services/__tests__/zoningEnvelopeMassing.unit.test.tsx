/**
 * ============================================================
 * FILE: src/services/__tests__/zoningEnvelopeMassing.unit.test.tsx
 * PURPOSE:
 *   Unit and React 19 integration tests for live 3D massing sync:
 *   1. createZoningEnvelopeFeature with heightOption ('wallPlate' | 'roof'),
 *      height/coverage/setback overrides, and EPSG:4326 [0,0] guardrails.
 *   2. createSolarShadowFeature Southern Hemisphere projection (Cape Town
 *      azimuth, winter vs summer reach, and [0,0] rejection).
 *   3. useMassingStore actions, auto-activation, resetOverrides, and
 *      syncParcelId parcel-switch reset behavior.
 *   4. JSDOM component integration for Parcel3DMassingCard, MassingSimulator,
 *      Planning3DMassingView, and Parcel3DMassingLayer (single parcel +
 *      assembled site + shadow layer ordering + parent render isolation).
 *
 * HARNESS: node:test + jsdom + React 19 createRoot/act.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- test fixtures construct synthetic GeoJSON/MapLibre props */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import {
  createSolarShadowFeature,
  createZoningEnvelopeFeature,
  SpatialThresholdFailure,
} from '@/services/ZoningEnvelopeMassingService';
import { useMassingStore } from '@/store/massingStore';
import { Parcel3DMassingLayer } from '@/components/map/Parcel3DMassingLayer';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import { Planning3DMassingView } from '@/components/planning/permitwise/Planning3DMassingView';
import type { ParcelRecord } from '@/types/domain';
import type { AssembledParcel } from '@/types/siteAssembly';

// ~30m x ~30m Cape Town erf polygon in WGS84 [lng, lat]
const CAPE_TOWN_PARCEL_GEOM: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4240, -33.9250],
      [18.4244, -33.9250],
      [18.4244, -33.9247],
      [18.4240, -33.9247],
      [18.4240, -33.9250],
    ],
  ],
};

const SECOND_PARCEL_GEOM: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4244, -33.9250],
      [18.4248, -33.9250],
      [18.4248, -33.9247],
      [18.4244, -33.9247],
      [18.4244, -33.9250],
    ],
  ],
};

function makeParcel(id: string, erfNumber: string, zoning: string, areaSqm: number): ParcelRecord {
  return {
    id,
    erfNumber,
    zoning,
    areaSqm,
    geometry: CAPE_TOWN_PARCEL_GEOM,
    center: { lng: 18.4242, lat: -33.92485 },
    properties: {},
  } as unknown as ParcelRecord;
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  g.IS_REACT_ACT_ENVIRONMENT = true;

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
    for (const [key, value] of Object.entries(saved)) {
      if (key === 'navigator') {
        Object.defineProperty(globalThis, 'navigator', {
          value,
          configurable: true,
        });
      } else {
        g[key] = value;
      }
    }
    dom.window.close();
  }
}

function setRangeValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('ZoningEnvelopeMassingService overrides & solar shadow', () => {
  it('uses maxPermissibleHeightRoofMeters when heightOption is roof and wallPlate otherwise', () => {
    const wallPlateFeat = createZoningEnvelopeFeature({
      id: 'erf-1029',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightOption: 'wallPlate',
    });
    const roofFeat = createZoningEnvelopeFeature({
      id: 'erf-1029',
      erfNumber: '1029',
      areaSqm: 540,
      zoning: 'SR1',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightOption: 'roof',
    });

    assert.strictEqual(wallPlateFeat.properties.height, 10.0);
    assert.strictEqual(wallPlateFeat.properties.heightOption, 'wallPlate');
    assert.strictEqual(roofFeat.properties.height, 11.0);
    assert.strictEqual(roofFeat.properties.heightOption, 'roof');
  });

  it('applies height, coverage, and setback overrides to the generated envelope', () => {
    const baseFeat = createZoningEnvelopeFeature({
      id: 'erf-1029',
      areaSqm: 1200,
      zoning: 'SR1',
      geometry: CAPE_TOWN_PARCEL_GEOM,
    });
    const baseArea = turfArea(baseFeat);

    const overriddenFeat = createZoningEnvelopeFeature({
      id: 'erf-1029',
      areaSqm: 1200,
      zoning: 'SR1',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightOverrideMeters: 18,
      coverageOverridePercent: 50,
      streetSetbackOverrideMeters: 4.0,
      commonSetbackOverrideMeters: 2.0,
    });

    assert.strictEqual(overriddenFeat.properties.height, 18);
    assert.strictEqual(overriddenFeat.properties.appliedSetbacks, true);
    assert.strictEqual(overriddenFeat.properties.streetSetbackM, 4.0);
    assert.strictEqual(overriddenFeat.properties.commonSetbackM, 2.0);
    assert.strictEqual(overriddenFeat.properties.simulatedCoveragePercent, 50);
    assert.strictEqual(overriddenFeat.properties.isSimulatedOverride, true);
    assert.ok(
      turfArea(overriddenFeat) < baseArea * 0.5,
      'Setback + 50% coverage override should shrink footprint area below 50% of base parcel'
    );
  });

  it('projects Southern Hemisphere ground shadows south in Cape Town and longer in June than December', () => {
    const winterNoon = createSolarShadowFeature({
      id: 'erf-1029',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightMeters: 15,
      solarHour: 12,
      solarMonth: 6,
    });
    const summerNoon = createSolarShadowFeature({
      id: 'erf-1029',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightMeters: 15,
      solarHour: 12,
      solarMonth: 12,
    });
    const morning = createSolarShadowFeature({
      id: 'erf-1029',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightMeters: 15,
      solarHour: 9,
      solarMonth: 6,
    });
    const afternoon = createSolarShadowFeature({
      id: 'erf-1029',
      geometry: CAPE_TOWN_PARCEL_GEOM,
      heightMeters: 15,
      solarHour: 15,
      solarMonth: 6,
    });

    assert.ok(winterNoon, 'winter noon shadow should be generated');
    assert.ok(summerNoon, 'summer noon shadow should be generated');
    assert.ok(morning, 'morning shadow should be generated');
    assert.ok(afternoon, 'afternoon shadow should be generated');

    assert.strictEqual(winterNoon.properties.shadowDirection, 'South');
    assert.strictEqual(morning.properties.shadowDirection, 'South-West');
    assert.strictEqual(afternoon.properties.shadowDirection, 'South-East');
    assert.ok(
      winterNoon.properties.shadowLengthMeters > summerNoon.properties.shadowLengthMeters,
      'June winter solstice shadow must be longer than December summer solstice shadow in Cape Town'
    );

    const parcelBbox = turfBbox(CAPE_TOWN_PARCEL_GEOM);
    const shadowBbox = turfBbox(winterNoon);
    assert.ok(
      shadowBbox[1] < parcelBbox[1],
      'Southern Hemisphere noon shadow must extend south (lower latitude) of the parcel'
    );
  });

  it('rejects [0, 0] Null-Island coordinates in shadow and envelope calculations', () => {
    const nullIslandGeom: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [0.001, 0],
          [0.001, 0.001],
          [0, 0],
        ],
      ],
    };

    assert.throws(
      () =>
        createSolarShadowFeature({
          geometry: nullIslandGeom,
          heightMeters: 12,
          solarHour: 12,
          solarMonth: 6,
        }),
      SpatialThresholdFailure
    );

    assert.throws(
      () =>
        createZoningEnvelopeFeature({
          geometry: nullIslandGeom,
          zoning: 'SR1',
          includeSolarShadow: true,
        }),
      SpatialThresholdFailure
    );
  });
});

describe('useMassingStore parcel-reset & override behavior', () => {
  beforeEach(() => {
    useMassingStore.getState().resetAll(null);
  });

  it('resets all simulation overrides cleanly when syncParcelId switches to a new parcel', () => {
    const store = useMassingStore.getState();
    store.syncParcelId('erf-100');
    store.setHeightMode('roof');
    store.setHeightOverrideMeters(22);
    store.setCoverageOverridePercent(75);
    store.setStreetSetbackOverrideMeters(2.0);
    store.setCommonSetbackOverrideMeters(1.0);
    store.setSolarHour(15);
    store.setSolarMonth(7);

    let s = useMassingStore.getState();
    assert.strictEqual(s.parcelId, 'erf-100');
    assert.strictEqual(s.heightMode, 'roof');
    assert.strictEqual(s.heightOverrideMeters, 22);
    assert.strictEqual(s.coverageOverridePercent, 75);
    assert.strictEqual(s.applySetbacks, true);
    assert.strictEqual(s.solarShadowEnabled, true);
    assert.strictEqual(s.isEnvelopeAutoActivated, true);

    // Same parcel ID is a no-op
    useMassingStore.getState().syncParcelId('erf-100');
    assert.strictEqual(useMassingStore.getState().heightOverrideMeters, 22);

    // Switching to a different parcel resets all overrides cleanly
    useMassingStore.getState().syncParcelId('erf-200');
    s = useMassingStore.getState();
    assert.strictEqual(s.parcelId, 'erf-200');
    assert.strictEqual(s.heightMode, 'wallPlate');
    assert.strictEqual(s.applySetbacks, false);
    assert.strictEqual(s.heightOverrideMeters, null);
    assert.strictEqual(s.coverageOverridePercent, null);
    assert.strictEqual(s.streetSetbackOverrideMeters, null);
    assert.strictEqual(s.commonSetbackOverrideMeters, null);
    assert.strictEqual(s.solarHour, 12);
    assert.strictEqual(s.solarMonth, 6);
    assert.strictEqual(s.solarShadowEnabled, false);
    assert.strictEqual(s.isEnvelopeAutoActivated, false);
  });
});

describe('Live 3D massing UI and MapLibre layer integration', () => {
  beforeEach(() => {
    useMassingStore.getState().resetAll(null);
  });

  it('syncs Parcel3DMassingCard Wall Plate / Top of Roof toggle to Parcel3DMassingLayer for single and assembled sites', async () => {
    await withDom(async ({ container, mount }) => {
      const renderedSources: Record<string, any> = {};
      const MockSource: React.FC<any> = ({ id, data, children }) => {
        renderedSources[id] = data;
        return <div data-source-id={id}>{children}</div>;
      };
      const MockLayer: React.FC<any> = ({ id, type }) => (
        <div data-layer-id={id} data-layer-type={type} />
      );

      const parcel = makeParcel('erf-1029', '1029', 'SR1', 540);
      let autoActivateCount = 0;

      await mount(
        <div>
          <Parcel3DMassingCard feature={parcel} />
          <Parcel3DMassingLayer
            SourceComponent={MockSource}
            LayerComponent={MockLayer}
            selectedErf={parcel}
            assembledParcels={[]}
            envelopeScenario={null}
            isVisibleByMapState={true}
            onAutoActivate3D={() => {
              autoActivateCount += 1;
            }}
          />
        </div>
      );

      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.height,
        10
      );

      const buttons = Array.from(container.querySelectorAll('button'));
      const roofBtn = buttons.find((b) => b.textContent?.includes('Top of Roof'));
      assert.ok(roofBtn, 'Top of Roof button must be rendered');

      await act(async () => {
        roofBtn.click();
      });

      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.height,
        11,
        'Switching to Top of Roof must update extrusion height to maxPermissibleHeightRoofMeters'
      );

      // Verify assembled site path also respects heightMode: 'roof'
      const assembled: AssembledParcel[] = [
        {
          id: 'p1',
          erfNumber: '101',
          suburb: 'Claremont',
          municipality: 'City of Cape Town',
          areaSqm: 600,
          currentZoning: 'SR1',
          currentValuationZar: 3000000,
          geometry: { type: 'Feature', properties: {}, geometry: CAPE_TOWN_PARCEL_GEOM },
        },
        {
          id: 'p2',
          erfNumber: '102',
          suburb: 'Claremont',
          municipality: 'City of Cape Town',
          areaSqm: 600,
          currentZoning: 'SR1',
          currentValuationZar: 3000000,
          geometry: { type: 'Feature', properties: {}, geometry: SECOND_PARCEL_GEOM },
        },
      ];

      await mount(
        <Parcel3DMassingLayer
          SourceComponent={MockSource}
          LayerComponent={MockLayer}
          selectedErf={null}
          assembledParcels={assembled}
          envelopeScenario={null}
          isVisibleByMapState={true}
        />
      );

      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.id,
        'assembled-site'
      );
      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.height,
        11,
        'Assembled site extrusion must also use Top of Roof height'
      );
      assert.strictEqual(autoActivateCount, 0);
    });
  });

  it('syncs MassingSimulator sliders to Parcel3DMassingLayer, updates Planning3DMassingView departures, renders shadow beneath extrusion, resets cleanly, and isolates parent renders', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const renderedSources: Record<string, any> = {};
      const MockSource: React.FC<any> = ({ id, data, children }) => {
        renderedSources[id] = data;
        return <div data-source-id={id}>{children}</div>;
      };
      const MockLayer: React.FC<any> = ({ id, type }) => (
        <div data-layer-id={id} data-layer-type={type} />
      );

      const parcelA = makeParcel('erf-A', '1029', 'SR1', 540);
      const parcelB = makeParcel('erf-B', '2048', 'GR2', 1200);
      let mapPageWrapperRenders = 0;
      let autoActivateCount = 0;

      const MapPageHarness: React.FC<{ parcel: ParcelRecord }> = ({ parcel }) => {
        mapPageWrapperRenders += 1;
        return (
          <div>
            <Planning3DMassingView feature={parcel} />
            <Parcel3DMassingLayer
              SourceComponent={MockSource}
              LayerComponent={MockLayer}
              selectedErf={parcel}
              assembledParcels={[]}
              envelopeScenario={null}
              isVisibleByMapState={false}
              onAutoActivate3D={() => {
                autoActivateCount += 1;
              }}
            />
          </div>
        );
      };

      await mount(<MapPageHarness parcel={parcelA} />);
      const rendersAfterMount = mapPageWrapperRenders;
      assert.strictEqual(
        container.querySelector('[data-source-id="capewise-zoning-envelope-src"]'),
        null,
        '3D envelope should be inactive before interaction when isVisibleByMapState is false'
      );

      const heightSlider = container.querySelector(
        'input[aria-label="Simulate building height in metres"]'
      ) as HTMLInputElement;
      const coverageSlider = container.querySelector(
        'input[aria-label="Simulate site coverage percentage"]'
      ) as HTMLInputElement;
      const streetSetbackSlider = container.querySelector(
        'input[aria-label="Simulate street building line setback in metres"]'
      ) as HTMLInputElement;
      const commonSetbackSlider = container.querySelector(
        'input[aria-label="Simulate common boundary setback in metres"]'
      ) as HTMLInputElement;
      const solarHourSlider = container.querySelector(
        'input[aria-label="Simulate solar time of day"]'
      ) as HTMLInputElement;

      assert.ok(heightSlider && coverageSlider && streetSetbackSlider && commonSetbackSlider && solarHourSlider);

      // Drag height slider -> auto-activates 3D envelope & updates departure indicator
      await act(async () => {
        setRangeValue(dom, heightSlider, '16');
      });

      assert.strictEqual(autoActivateCount, 1, 'Adjusting slider should auto-activate 3D envelope once');
      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.height,
        16
      );
      assert.ok(
        container.textContent?.includes('+6.0m departure'),
        'Planning3DMassingView should display live height departure delta'
      );

      // Drag coverage, street setback, common setback, and solar hour sliders
      await act(async () => {
        setRangeValue(dom, coverageSlider, '70');
        setRangeValue(dom, streetSetbackSlider, '1.5');
        setRangeValue(dom, commonSetbackSlider, '0.5');
        setRangeValue(dom, solarHourSlider, '15');
      });

      assert.ok(
        container.textContent?.includes('+20% departure'),
        'Planning3DMassingView should display live coverage departure'
      );
      assert.ok(
        container.textContent?.includes('Building line departure'),
        'Planning3DMassingView should display setback departure'
      );

      // Verify shadow layer is rendered beneath the extrusion layer in DOM order
      const sourceNodes = Array.from(container.querySelectorAll('[data-source-id]'));
      const sourceIds = sourceNodes.map((n) => n.getAttribute('data-source-id'));
      assert.deepStrictEqual(sourceIds, [
        'capewise-zoning-shadow-src',
        'capewise-zoning-envelope-src',
      ]);
      assert.strictEqual(
        renderedSources['capewise-zoning-shadow-src']?.features?.[0]?.properties?.shadowDirection,
        'South-East'
      );

      // Verify root MapPageHarness did NOT re-render during slider drags
      assert.strictEqual(
        mapPageWrapperRenders,
        rendersAfterMount,
        'Slider updates must not trigger parent MapPage re-renders'
      );

      // Click Reset to DMS 2015 Rights -> clears shadow and restores statutory height
      const resetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Reset to DMS 2015 Rights')
      );
      assert.ok(resetBtn, 'Reset button must exist');

      await act(async () => {
        resetBtn.click();
      });

      assert.strictEqual(
        container.querySelector('[data-source-id="capewise-zoning-shadow-src"]'),
        null,
        'Reset must clear solar shadow polygon layer'
      );
      assert.strictEqual(
        renderedSources['capewise-zoning-envelope-src']?.features?.[0]?.properties?.height,
        10
      );

      // Re-apply an override then switch to parcelB -> store must reset to parcelB's DMS defaults
      await act(async () => {
        setRangeValue(dom, heightSlider, '24');
      });
      assert.strictEqual(useMassingStore.getState().heightOverrideMeters, 24);

      await mount(<MapPageHarness parcel={parcelB} />);
      assert.strictEqual(useMassingStore.getState().parcelId, 'erf-B');
      assert.strictEqual(useMassingStore.getState().heightOverrideMeters, null);
      assert.strictEqual(useMassingStore.getState().solarShadowEnabled, false);
    });
  });
});
