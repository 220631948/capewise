/**
 * ============================================================
 * FILE: src/components/map/__tests__/ArcGisSpatialGeoprocessingHUD.unit.test.tsx
 * PURPOSE:
 *   Unit and JSDOM integration tests for ArcGisSpatialGeoprocessingHUD and
 *   geoprocessingDataAdapter:
 *   - Live municipal cadastre intersection via spatialAnalysisBus (not limited to 6 fixtures)
 *   - Rejection of [0, 0] coordinates in EPSG:4326 validation
 *   - Live POI amenity scoring vs explicit fallback benchmarks
 *   - Visible provenance badges (Live Municipal Layers vs DEMO_FIXTURE_CADASTRE)
 *   - dataProvenance tagging in GeoJSON, CSV, and CRM deal notes
 *   - Explicit user confirmation gate before creating a CRM deal from DEMO_FIXTURE_CADASTRE
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by scripts/qa/run-discovered-tests.mjs.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite verifying live geoprocessing data wiring and
 *     DEMO_FIXTURE_CADASTRE provenance guardrails.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import turfBuffer from '@turf/buffer';
import { point } from '@turf/helpers';
import {
  CADASTRE_PARCELS_STORE_PROVENANCE,
  LIVE_MUNICIPAL_PROVENANCE,
  buildGeoprocessingCsv,
  buildGeoprocessingDealPayload,
  buildGeoprocessingGeoJson,
  computeAmenityMatrix,
  intersectGeoprocessingParcels,
  isValidEpsg4326Coordinate,
} from '../geoprocessingDataAdapter';

const SEA_POINT_CENTER: [number, number] = [18.3890, -33.9170];
const RETREAT_CENTER: [number, number] = [18.4720, -34.0580];

function makeLiveParcelFeature(
  id: string,
  erfNumber: string,
  lng: number,
  lat: number,
  suburb = 'Sea Point',
  valuation = 5400000,
): GeoJSON.Feature {
  const d = 0.0002;
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lng - d, lat - d],
        [lng + d, lat - d],
        [lng + d, lat + d],
        [lng - d, lat + d],
        [lng - d, lat - d],
      ]],
    },
    properties: {
      OBJECTID: id,
      ERF_NO: erfNumber,
      OFC_SBRB_NAME: suburb,
      ADR_NO: '14',
      STR_NAME: 'Beach',
      LU_STR_NAME_TYPE: 'Road',
      ZONING_CODE: 'GR4',
      ZONING: 'General Residential 4',
      VALUATION: valuation,
      EXTENT_M2: 640,
      layerId: 'erf_boundaries',
      category: 'cadastre',
    },
  };
}

function makeLivePoiFeature(
  id: string,
  name: string,
  layerId: string,
  lng: number,
  lat: number,
): GeoJSON.Feature {
  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Point',
      coordinates: [lng, lat],
    },
    properties: {
      NAME: name,
      layerId,
    },
  };
}

async function withRadixDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const savedKeys = [
    'window',
    'document',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'Event',
    'MouseEvent',
    'PointerEvent',
    'KeyboardEvent',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const saved: Record<string, unknown> = {};
  for (const k of savedKeys) saved[k] = g[k];

  const rAF = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const w = dom.window as unknown as Record<string, unknown>;
  w.ResizeObserver = MockResizeObserver;
  w.requestAnimationFrame = rAF;
  w.cancelAnimationFrame = cAF;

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
    for (const k of savedKeys) {
      if (saved[k] === undefined) {
        delete g[k];
      } else {
        g[k] = saved[k];
      }
    }
    dom.window.close();
  }
}

describe('geoprocessingDataAdapter — live spatial queries & provenance', () => {
  it('validates EPSG:4326 [lng, lat] and rejects [0, 0] coordinates', () => {
    assert.strictEqual(isValidEpsg4326Coordinate([18.4241, -33.9249]), true);
    assert.strictEqual(isValidEpsg4326Coordinate([0, 0]), false);
    assert.strictEqual(isValidEpsg4326Coordinate([0.0001, -0.0001]), false);
    assert.strictEqual(isValidEpsg4326Coordinate([200, -33]), false);
    assert.strictEqual(isValidEpsg4326Coordinate([18.4, 95]), false);
    assert.strictEqual(isValidEpsg4326Coordinate(null), false);
  });

  it('intersects live municipal cadastre layers and tags results as LIVE_MUNICIPAL_LAYERS', () => {
    const queryBuffer = turfBuffer(point(SEA_POINT_CENTER), 0.5, { units: 'kilometers', steps: 32 }) as GeoJSON.Feature<GeoJSON.Polygon>;
    const liveFeatures: GeoJSON.Feature[] = [
      makeLiveParcelFeature('live-sp-101', '90101', 18.3891, -33.9171, 'Sea Point', 6100000),
      makeLiveParcelFeature('live-sp-102', '90102', 18.3896, -33.9174, 'Sea Point', 7200000),
      // Far away parcel outside 500m buffer
      makeLiveParcelFeature('live-distant', '99999', 18.6000, -33.8500, 'Bellville', 2200000),
      // Invalid [0, 0] parcel must be rejected
      makeLiveParcelFeature('live-invalid', '00000', 0, 0, 'Invalid', 100000),
    ];

    const result = intersectGeoprocessingParcels({
      queryPolygon: queryBuffer,
      liveFeatures,
    });

    assert.strictEqual(result.dataProvenance, LIVE_MUNICIPAL_PROVENANCE);
    assert.strictEqual(result.isDemoFallback, false);
    assert.strictEqual(result.parcels.length, 2);
    assert.deepStrictEqual(
      result.parcels.map((p) => p.erfNumber).sort(),
      ['90101', '90102'],
    );
    for (const p of result.parcels) {
      assert.strictEqual(p.dataProvenance, LIVE_MUNICIPAL_PROVENANCE);
    }
  });

  it('falls back to CADASTRE_PARCELS_STORE with DEMO_FIXTURE_CADASTRE provenance only when no live cadastre features exist', () => {
    const queryBuffer = turfBuffer(point(RETREAT_CENTER), 0.5, { units: 'kilometers', steps: 32 }) as GeoJSON.Feature<GeoJSON.Polygon>;

    // Even if collectAllVectorFeatures returned demo-tagged entries, they must not count as live features
    const result = intersectGeoprocessingParcels({
      queryPolygon: queryBuffer,
      liveFeatures: [],
    });

    assert.strictEqual(result.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.strictEqual(result.isDemoFallback, true);
    assert.ok(result.parcels.length >= 1, 'should return fallback Retreat erf 1029');
    assert.strictEqual(result.parcels[0].erfNumber, '1029');
    assert.strictEqual(result.parcels[0].dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
  });

  it('scores amenities from live municipal POI layers when present and falls back only when absent', () => {
    const livePois: GeoJSON.Feature[] = [
      makeLivePoiFeature('poi-1', 'Sea Point Primary', 'schools', 18.3895, -33.9172),
      makeLivePoiFeature('poi-2', 'Sea Point Clinic', 'odp_health', 18.3900, -33.9175),
      makeLivePoiFeature('poi-3', 'Sea Point SAPS', 'police_stations', 18.3885, -33.9168),
      makeLivePoiFeature('poi-4', 'MyCiTi Sea Point', 'odp_myciti_stops', 18.3892, -33.9169),
      makeLivePoiFeature('poi-5', 'Sea Point Promenade Park', 'odp_parks', 18.3880, -33.9165),
    ];

    const liveMatrix = computeAmenityMatrix({
      center: SEA_POINT_CENTER,
      bufferRadiusMeters: 500,
      liveFeatures: livePois,
      fallbackBenchmarks: [],
    });

    assert.strictEqual(liveMatrix.dataProvenance, LIVE_MUNICIPAL_PROVENANCE);
    assert.strictEqual(liveMatrix.isDemoFallback, false);
    assert.strictEqual(liveMatrix.livePoiCount, 5);
    assert.ok(liveMatrix.overallScore >= 90, `expected high score for nearby live POIs, got ${liveMatrix.overallScore}`);

    const fallbackMatrix = computeAmenityMatrix({
      center: RETREAT_CENTER,
      bufferRadiusMeters: 500,
      liveFeatures: [],
      fallbackBenchmarks: [
        { name: 'South Peninsula High School', category: 'school', coordinates: [18.4740, -34.0565] },
      ],
    });

    assert.strictEqual(fallbackMatrix.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.strictEqual(fallbackMatrix.isDemoFallback, true);
    assert.strictEqual(fallbackMatrix.livePoiCount, 0);
  });

  it('includes dataProvenance in every GeoJSON feature, CSV row, and CRM deal note', () => {
    const queryBuffer = turfBuffer(point(RETREAT_CENTER), 0.5, { units: 'kilometers', steps: 32 }) as GeoJSON.Feature<GeoJSON.Polygon>;
    const fallbackResult = intersectGeoprocessingParcels({
      queryPolygon: queryBuffer,
      liveFeatures: [],
    });

    const geoJson = buildGeoprocessingGeoJson({
      effectiveQueryPolygon: queryBuffer,
      bufferRadiusMeters: 500,
      amenityScore: 78,
      parcels: fallbackResult.parcels,
      dataProvenance: fallbackResult.dataProvenance,
    });

    assert.strictEqual(geoJson.properties.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.ok(geoJson.features.length >= 2, 'should include buffer feature + parcel feature(s)');
    for (const feat of geoJson.features) {
      assert.strictEqual(feat.properties.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    }

    const csv = buildGeoprocessingCsv({
      parcels: fallbackResult.parcels,
      dataProvenance: fallbackResult.dataProvenance,
    });
    const lines = csv.split('\r\n');
    assert.ok(lines[0].includes('dataProvenance'), 'CSV header must include dataProvenance');
    for (let i = 1; i < lines.length; i++) {
      assert.ok(lines[i].includes(CADASTRE_PARCELS_STORE_PROVENANCE), `CSV row ${i} must include dataProvenance`);
    }

    const deal = buildGeoprocessingDealPayload({
      parcels: fallbackResult.parcels,
      totalValuation: 1450000,
      totalExtentM2: 495,
      totalMonthlyRates: 950,
      zoningCounts: { SR1: 1 },
      amenityScore: 78,
      dataProvenance: fallbackResult.dataProvenance,
    });
    assert.strictEqual(deal.dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.ok(deal.notes.includes(`dataProvenance: ${CADASTRE_PARCELS_STORE_PROVENANCE}`));
    assert.ok(deal.notes.includes('DEMO FIXTURE'));
  });
});

describe('ArcGisSpatialGeoprocessingHUD — provenance badges and demo deal gate', () => {
  it('renders DEMO_FIXTURE_CADASTRE badge and blocks silent deal creation until explicitly confirmed', async () => {
    await withRadixDom(async ({ container, mount }) => {
      const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');
      const createdDeals: Array<Record<string, unknown>> = [];

      await mount(
        React.createElement(ArcGisSpatialGeoprocessingHUD, {
          isOpen: true,
          center: RETREAT_CENTER,
          onClose: () => {},
          getLiveFeatures: () => [],
          onCreateDeal: (payload) => {
            createdDeals.push(payload as Record<string, unknown>);
          },
        }),
      );

      const headerBadge = container.querySelector('[data-testid="geoprocessing-header-provenance-badge"]');
      assert.ok(headerBadge, 'header provenance badge must render');
      assert.strictEqual(headerBadge.textContent?.trim(), CADASTRE_PARCELS_STORE_PROVENANCE);

      // Click "+ Create Demo Deal" — must NOT silently call onCreateDeal
      const buttons = Array.from(container.querySelectorAll('button'));
      const createBtn = buttons.find((b) => b.textContent?.includes('Create Demo Deal'));
      assert.ok(createBtn, 'Create Demo Deal button must render when fallback is active');

      await act(async () => {
        createBtn.click();
      });

      assert.strictEqual(createdDeals.length, 0, 'demo deal creation must be blocked pending explicit confirmation');

      const confirmBanner = container.querySelector('[data-testid="demo-deal-confirmation-banner"]');
      assert.ok(confirmBanner, 'explicit confirmation banner must appear');
      assert.ok(confirmBanner.textContent?.includes(CADASTRE_PARCELS_STORE_PROVENANCE));

      const confirmBtn = Array.from(confirmBanner.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Confirm Demo Deal'),
      );
      assert.ok(confirmBtn, 'Confirm Demo Deal button must exist');

      await act(async () => {
        confirmBtn.click();
      });

      assert.strictEqual(createdDeals.length, 1, 'confirmed demo deal must invoke onCreateDeal');
      assert.strictEqual(createdDeals[0].dataProvenance, CADASTRE_PARCELS_STORE_PROVENANCE);
      assert.ok(String(createdDeals[0].notes).includes(CADASTRE_PARCELS_STORE_PROVENANCE));
    });
  });

  it('renders Live Municipal Layers badge and allows direct deal creation with live provenance', async () => {
    await withRadixDom(async ({ container, mount }) => {
      const { ArcGisSpatialGeoprocessingHUD } = await import('../ArcGisSpatialGeoprocessingHUD');
      const createdDeals: Array<Record<string, unknown>> = [];
      const liveFeatures = [
        makeLiveParcelFeature('live-sp-201', '90201', 18.3891, -33.9171, 'Sea Point', 6500000),
      ];

      await mount(
        React.createElement(ArcGisSpatialGeoprocessingHUD, {
          isOpen: true,
          center: SEA_POINT_CENTER,
          onClose: () => {},
          getLiveFeatures: () => liveFeatures,
          onCreateDeal: (payload) => {
            createdDeals.push(payload as Record<string, unknown>);
          },
        }),
      );

      const headerBadge = container.querySelector('[data-testid="geoprocessing-header-provenance-badge"]');
      assert.ok(headerBadge, 'header provenance badge must render');
      assert.strictEqual(headerBadge.textContent?.trim(), 'Live Municipal Layers');

      const buttons = Array.from(container.querySelectorAll('button'));
      const createBtn = buttons.find((b) => b.textContent?.includes('+ Create Deal (1)'));
      assert.ok(createBtn, 'Create Deal button must render for live parcel');

      await act(async () => {
        createBtn.click();
      });

      assert.strictEqual(createdDeals.length, 1, 'live deal should proceed without demo blocker');
      assert.strictEqual(createdDeals[0].dataProvenance, LIVE_MUNICIPAL_PROVENANCE);
      assert.ok(String(createdDeals[0].notes).includes(`dataProvenance: ${LIVE_MUNICIPAL_PROVENANCE}`));
    });
  });
});
