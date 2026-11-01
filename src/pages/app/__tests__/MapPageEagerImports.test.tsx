/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageEagerImports.test.tsx
 * PURPOSE:
 *   Behavior regression suite for the /app/map eager-mount surface (PERF-005).
 *   Proves two things without a browser: (1) annotation/drawing marker anchors are
 *   derived from the parcel's own geometry via the repo's centroid contract, rather
 *   than from its bounding-box envelope, and (2) the map chrome and planning-overlay
 *   services that were eager at mount are now absent before their trigger and present
 *   after it.
 * RESPONSIBILITIES:
 *   - Assert buildDrawingAnnotationMarkers matches @turf/centroid on a concave L-shape
 *   - Assert the bbox-corner anchor of commit 08f47c4 is demonstrably wrong (it lands off the lot)
 *   - Assert the anchor is shape-aware: two parcels sharing one envelope must not share one anchor
 *   - Assert non-Polygon geometryTypes (Point / LineString / MultiPolygon) still yield markers
 *   - Assert Null-Island and malformed geometry fail structured + loud, never silently
 *   - Assert deferred chrome is a lazy boundary that contributes no markup until it resolves
 *   - Assert the planning-overlay services are absent until the activation gate loads them
 * ARCHITECTURE ROLE:
 *   Quality gate for src/pages/app/MapPage.tsx. Not wired into package.json
 *   `test:quality` by this workstream — the sprint lead wires it at integration.
 *   Runs directly: npx tsx --test src/pages/app/__tests__/MapPageEagerImports.test.tsx
 * DEPENDENCIES:
 *   - node:test + node:assert/strict (repo unit-test idiom, no jsdom)
 *   - @turf/centroid + @turf/boolean-point-in-polygon + @turf/distance as independent oracles
 *   - @/pages/app/MapPage (imports cleanly under tsx; verified in Node)
 * DATA FLOW:  Input: synthetic GeoJSON fixtures  Output: assertions on marker coords / SSR markup
 * CHANGE NOTES:
 *   - The concave fixture pins three MEASURED properties: the bbox corner is outside the
 *     parcel, it is ~20 m from the centroid, and it is identical for a parcel and its own
 *     bounding rectangle — i.e. envelope-blind. Those are what makes it a defect.
 *   - Deliberately NOT asserted: "the centroid is always inside the parcel". @turf/centroid
 *     averages edge midpoints and for a strongly concave ring it can also fall outside.
 *     turf.centroid is the contract this repo shipped and the one restored here; a
 *     guaranteed-inside anchor would need @turf/point-on-feature and is a separate decision.
 *   - Coordinates are Cape Town WGS84 [lng, lat]; test 4 pins that order.
 *   - No jsdom: `window` is intentionally undefined at module scope, which also proves the
 *     marker helper is pure and does not need the DOM.
 *   - Verification limit, stated so it is not mistaken for coverage: tests 8-9 prove the
 *     BOUNDARY defers (lazy type + zero markup leak + resolves to a real component). They
 *     cannot prove the placeholder markup MapPage itself passes at each render site — that
 *     JSX lives inside MapPage's own tree and mounting it needs a browser plus the Firebase
 *     and theme providers. Only MapLegend is rendered for real here; the other three need
 *     `window` or an AuthProvider at render time. The skeleton/role=status treatment at the
 *     real sites is verified by inspection and by the production build, not by this file.
 * AI AGENT NOTES:
 *   - Do NOT "fix" a failing centroid assertion by loosening the tolerance: the centroid IS the contract.
 *   - Do not move marker math back onto a synchronous mount path; see the idle-budgeted
 *     `drawingAnnotationMarkers` effect in MapPage.
 *   - Do not add this file to package.json `test:quality`; WP-1 owns the manifest.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { Suspense } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import centroid from '@turf/centroid';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import {
  buildDrawingAnnotationMarkers,
  deferredMapChrome,
  loadPlanningOverlayServices,
  peekPlanningOverlayServices,
} from '@/pages/app/MapPage';

const asFeature = (geometry: unknown) => ({ type: 'Feature', properties: {}, geometry }) as any;
const asPoint = (coordinates: [number, number]) => ({ type: 'Point', coordinates }) as any;

/**
 * Concave "L" parcel in Cape Town, WGS84 [longitude, latitude].
 *
 *   F------E
 *   |      |            bottom strip: x[18.4700 .. 18.4720] y[-33.9200 .. -33.9195]
 *   |      D------C     left arm:     x[18.4708 .. 18.4720] is NOT part of the parcel
 *   |      |  (notch)
 *   A------B
 *
 * Its envelope corner is [18.4710, -33.9190], which sits in the carved-out notch — on the
 * neighbouring erf, about 20 m from the parcel's own centroid.
 */
const L_SHAPED_POLYGON = {
  type: 'Polygon',
  coordinates: [
    [
      [18.47, -33.92],
      [18.472, -33.92],
      [18.472, -33.9195],
      [18.4708, -33.9195],
      [18.4708, -33.918],
      [18.47, -33.918],
      [18.47, -33.92],
    ],
  ],
} as const;

/**
 * The exact bounding rectangle of L_SHAPED_POLYGON. Same envelope, different lot:
 * an envelope-derived anchor cannot tell these two parcels apart.
 */
const BOUNDING_RECTANGLE = {
  type: 'Polygon',
  coordinates: [
    [
      [18.47, -33.92],
      [18.472, -33.92],
      [18.472, -33.918],
      [18.47, -33.918],
      [18.47, -33.92],
    ],
  ],
} as const;

const ENVELOPE_CORNER: [number, number] = [18.471, -33.919];

/** The bbox-corner anchor commit 08f47c4 substituted for the centroid, reimplemented here
 *  only so the test can show what it produced. Not used by the implementation. */
function envelopeCorner(geometry: any): [number, number] {
  const coords = geometry.coordinates[0];
  let minLng = coords[0][0], maxLng = coords[0][0], minLat = coords[0][1], maxLat = coords[0][1];
  for (let i = 1; i < coords.length; i++) {
    if (coords[i][0] < minLng) minLng = coords[i][0];
    if (coords[i][0] > maxLng) maxLng = coords[i][0];
    if (coords[i][1] < minLat) minLat = coords[i][1];
    if (coords[i][1] > maxLat) maxLat = coords[i][1];
  }
  return [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
}

function markerFor(geometry: unknown, id = 'drawing-l-shape') {
  const fc = buildDrawingAnnotationMarkers([
    { id, geometry, imageUrl: 'https://example.test/a.png', title: 'Annotation' },
  ] as any);
  assert.equal(fc.features.length, 1, `expected exactly one annotation marker for ${id}`);
  return fc.features[0] as any;
}

test('1. concave L-shaped parcel marker equals the turf.centroid oracle, not the envelope corner', () => {
  const coords: [number, number] = markerFor(L_SHAPED_POLYGON).geometry.coordinates;

  // The centroid is the contract: reproduce @turf/centroid exactly.
  assert.deepEqual(
    coords,
    centroid(asFeature(L_SHAPED_POLYGON)).geometry.coordinates,
    'marker anchor must equal turf.centroid output',
  );

  // And the envelope corner must be demonstrably different, so this test would have
  // caught the regression instead of merely restating the implementation.
  assert.notDeepEqual(coords, envelopeCorner(L_SHAPED_POLYGON), 'marker anchor must NOT be the bbox corner center');
});

test('2. the shipped envelope-corner anchor sat off the lot and could not see the parcel shape', () => {
  const coords: [number, number] = markerFor(L_SHAPED_POLYGON).geometry.coordinates;

  // (a) The envelope corner is NOT on this parcel: the annotation marker landed on the
  //     neighbouring erf. This is the user-visible misinformation the fix removes.
  assert.equal(
    booleanPointInPolygon(asPoint(ENVELOPE_CORNER), L_SHAPED_POLYGON as any, { ignoreBoundary: true }),
    false,
    'the bbox corner of a concave parcel falls outside the parcel — this is the bug being pinned',
  );

  // (b) The miss is material, not sub-pixel: visible at street zoom.
  const missMeters = distance(asPoint(coords), asPoint(ENVELOPE_CORNER), { units: 'meters' });
  assert.ok(missMeters > 10, `expected a >10 m misplacement, measured ${missMeters.toFixed(1)} m`);

  // (c) Envelope-blindness, the structural defect: this parcel and its own bounding
  //     rectangle share one envelope corner, so an envelope-derived anchor gives both the
  //     same dot. A geometry-derived anchor separates them.
  assert.deepEqual(envelopeCorner(BOUNDING_RECTANGLE), envelopeCorner(L_SHAPED_POLYGON));
  assert.notDeepEqual(
    markerFor(BOUNDING_RECTANGLE, 'drawing-rect').geometry.coordinates,
    coords,
    'two different parcels must not share one annotation anchor',
  );

  // (d) Convex sanity check, so (a) is not mistaken for "centroids are always inside":
  //     for an uncomplicated erf both anchors are on the lot.
  const rectCoords: [number, number] = markerFor(BOUNDING_RECTANGLE, 'drawing-rect').geometry.coordinates;
  assert.equal(
    booleanPointInPolygon(asPoint(rectCoords), BOUNDING_RECTANGLE as any, { ignoreBoundary: true }),
    true,
    'a convex parcel anchor stays on its own lot',
  );
});

test('3. every Drawing.geometryType yields a marker (Point / LineString / MultiPolygon)', () => {
  // `Drawing.geometryType` admits Point | LineString | Polygon | MultiPolygon.
  // The bbox path special-cased Polygon and silently dropped the other three, with no
  // error logged, so an annotation on a line or multipart drawing simply vanished.
  const pointGeom = { type: 'Point', coordinates: [18.4729, -33.9183] };
  assert.deepEqual(
    markerFor(pointGeom, 'drawing-point').geometry.coordinates,
    centroid(asFeature(pointGeom)).geometry.coordinates,
    'Point marker must equal the turf.centroid oracle',
  );

  const lineGeom = { type: 'LineString', coordinates: [[18.47, -33.92], [18.472, -33.918]] };
  assert.deepEqual(
    markerFor(lineGeom, 'drawing-line').geometry.coordinates,
    centroid(asFeature(lineGeom)).geometry.coordinates,
    'LineString marker must equal the turf.centroid oracle',
  );

  const multiGeom = { type: 'MultiPolygon', coordinates: [L_SHAPED_POLYGON.coordinates] };
  assert.deepEqual(
    markerFor(multiGeom, 'drawing-multi').geometry.coordinates,
    centroid(asFeature(multiGeom)).geometry.coordinates,
    'MultiPolygon marker must equal the turf.centroid oracle',
  );
});

test('4. marker carries the annotation payload and stays EPSG:4326 [lng, lat]', () => {
  const marker = markerFor(L_SHAPED_POLYGON);
  assert.equal(marker.type, 'Feature');
  assert.equal(marker.geometry.type, 'Point');
  assert.equal(marker.properties.id, 'drawing-l-shape');
  assert.equal(marker.properties.title, 'Annotation');
  assert.equal(marker.properties.imageUrl, 'https://example.test/a.png');

  const [lng, lat] = marker.geometry.coordinates;
  assert.ok(lng > -180 && lng < 180, 'longitude within lng[-180,180]');
  assert.ok(lat > -90 && lat < 90, 'latitude within lat[-90,90]');
  assert.ok(lng > lat, 'order is [lng, lat]: the 18.x easting must come first, never the -33.x');
});

test('5. a geometry resolving to Null Island is rejected, structured and loud', (t) => {
  // `isNullIsland` rejects exactly [0,0], which is what a Point drawing dropped at the
  // origin resolves to. A near-origin-but-not-origin coordinate is a real location and is
  // deliberately not rejected here — the guard is never widened.
  const logged: unknown[][] = [];
  const spy = t.mock.method(console, 'error', (...args: unknown[]) => {
    logged.push(args);
  });

  const fc = buildDrawingAnnotationMarkers([
    { id: 'origin-point', geometry: { type: 'Point', coordinates: [0, 0] }, imageUrl: 'https://example.test/x.png', title: 'Origin' },
  ] as any);

  assert.equal(fc.features.length, 0, 'a Null-Island marker must be dropped, not rendered at [0,0]');
  assert.equal(spy.mock.calls.length, 1, 'the rejection must be logged, never swallowed by an empty catch');
  assert.equal((logged[0][1] as any)?.code, 'NULL_ISLAND_REJECTED', 'structured, greppable failure code');
  assert.equal((logged[0][1] as any)?.drawingId, 'origin-point', 'the failing drawing must be identifiable');
});

test('6. malformed geometry fails loud and keeps every other marker', (t) => {
  const logged: unknown[][] = [];
  const spy = t.mock.method(console, 'error', (...args: unknown[]) => {
    logged.push(args);
  });

  const fc = buildDrawingAnnotationMarkers([
    { id: 'broken', geometry: '{ not json', imageUrl: 'https://example.test/x.png', title: 'Broken' },
    { id: 'good', geometry: L_SHAPED_POLYGON, imageUrl: 'https://example.test/y.png', title: 'Good' },
  ] as any);

  assert.equal(fc.features.length, 1, 'one bad drawing must not evict the healthy marker');
  assert.equal((fc.features[0] as any).properties.id, 'good');
  assert.equal(spy.mock.calls.length, 1, 'the parse failure must be logged');
  assert.equal((logged[0][1] as any)?.code, 'MARKER_GEOMETRY_UNUSABLE');
  assert.equal((logged[0][1] as any)?.drawingId, 'broken');
});

test('7. empty and image-less drawings short-circuit to an empty collection', () => {
  assert.deepEqual(buildDrawingAnnotationMarkers([] as any), {
    type: 'FeatureCollection',
    features: [],
  });
  const fc = buildDrawingAnnotationMarkers([
    { id: 'no-image', geometry: L_SHAPED_POLYGON, imageUrl: null, title: 'No image' },
  ] as any);
  assert.equal(fc.features.length, 0, 'only image-bearing annotations get a marker');
});

// ===========================================================================
// PERF-005 WP-2 task 2 — the eager-mount deferrals
// ===========================================================================

/**
 * Each entry is one of the four map-chrome boundaries that used to be static imports.
 * The absence proof does not rely on knowing each component's markup: the deferred render
 * must equal the fallback's own markup exactly, so any contribution from the component
 * itself would fail the assertion.
 */
const CHROME_BOUNDARIES = [
  { key: 'MapLegend' as const, moduleName: 'MapLegend', load: () => import('@/components/map/MapLegend') },
  {
    key: 'SpatialDiagnosticsOverlay' as const,
    moduleName: 'SpatialDiagnosticsOverlay',
    load: () => import('@/components/map/SpatialDiagnosticsOverlay'),
  },
  {
    key: 'MapRightRail' as const,
    moduleName: 'MapRightRail',
    load: () => import('@/components/map/rail/MapRightRail'),
  },
  {
    key: 'ParcelHoverTooltip' as const,
    moduleName: 'ParcelHoverTooltip',
    load: () => import('@/components/map/ParcelHoverTooltip'),
  },
];

test('8. the four deferred chrome components contribute NOTHING at first paint', (t) => {
  for (const boundary of CHROME_BOUNDARIES) {
    const Lazy = deferredMapChrome[boundary.key];

    // A boundary that is not a React.lazy type would render synchronously, i.e. still eager.
    assert.equal(
      (Lazy as any)?.$$typeof,
      Symbol.for('react.lazy'),
      `${boundary.key} must be a lazy boundary, not an eagerly-parsed component`,
    );

    const fallback = React.createElement('div', { 'data-slot': boundary.key, className: 'animate-pulse' });
    const deferred = renderToStaticMarkup(
      React.createElement(Suspense, { fallback }, React.createElement(Lazy as any, {})),
    );

    // Comparing against the fallback's own markup means any leak from the component fails,
    // without this test having to know what each component renders.
    assert.equal(
      deferred,
      renderToStaticMarkup(fallback),
      `${boundary.key} must suspend to its placeholder; the deferred render leaked component markup`,
    );
    t.diagnostic(`${boundary.key} deferred render: ${deferred}`);
  }
});

test('9. the same chrome is PRESENT once its chunk resolves', async () => {
  for (const boundary of CHROME_BOUNDARIES) {
    const mod = await boundary.load();
    assert.equal(
      typeof mod[boundary.moduleName],
      'function',
      `${boundary.key} must resolve to a real component after the trigger`,
    );
  }

  // Concretely close the loop on the one boundary that is renderable without a DOM or a
  // React context provider: the same slot that held the placeholder now holds the legend.
  const { MapLegend } = await import('@/components/map/MapLegend');
  const resolved = renderToStaticMarkup(React.createElement(MapLegend, { activeLayers: ['cadastre'] }));
  assert.ok(
    resolved.includes('data-overlay-id="map-legend"'),
    'the resolved legend must actually render its own markup',
  );
});

test('10. the planning-overlay services are ABSENT before the activation gate fires', () => {
  // Nothing at module scope loads them; only the `planning_*` layer gates do.
  assert.equal(
    peekPlanningOverlayServices(),
    null,
    'planning services must not be materialised until a planning layer is activated',
  );
});

test('11. the activation gate loads them once, and they actually work', async () => {
  const services = await loadPlanningOverlayServices();

  assert.deepEqual(Object.keys(services).sort(), [
    'ClimateResilienceService',
    'FifteenMinuteCityService',
    'ServiceHotspotService',
  ]);

  // Present after the trigger, and observable through the same probe used before it.
  assert.equal(peekPlanningOverlayServices(), services, 'the loaded set must be cached, not rebuilt');

  // Memoised: a second call hands back the identical object rather than re-importing.
  await assert.equal(await loadPlanningOverlayServices(), services, 'concurrent/repeat loads must share one promise');

  // The deferred module is functional, not merely reachable: isochrones are computed
  // synchronously once the chunk is there, on a real Cape Town centre in [lng, lat] order.
  const geojson = services.FifteenMinuteCityService.getIsochronesGeoJSON([18.4735, -34.0583]);
  assert.equal(geojson.type, 'FeatureCollection');
  assert.ok(geojson.features.length > 0, 'isochrone overlay must produce features');
  const [lng, lat] = ((geojson.features[0] as any).geometry.coordinates as number[][])
    .flat(2)
    .slice(0, 2) as [number, number];
  assert.ok(lng > 17 && lng < 19, `longitude stays in the CoCT envelope, got ${lng}`);
  assert.ok(lat < -33 && lat > -35, `latitude stays in the CoCT envelope, got ${lat}`);
});

test('12. MapRightRail stays mounted only while visible, so its chunk waits for the trigger', async () => {
  // The render site is gated on (showGisAgent || showMarketChat). That is safe because the
  // component owns no internal state — its tab and visibility are props — and it already
  // returned null while hidden, so nothing observable is lost by deferring its mount.
  const mod = await import('@/components/map/rail/MapRightRail');
  const html = renderToStaticMarkup(
    React.createElement(mod.MapRightRail, {
      activeTab: 'agent',
      onTabChange: () => {},
      showGisAgent: false,
      showMarketChat: false,
      onClose: () => {},
    } as any),
  );
  assert.equal(html, '', 'hidden rail already rendered nothing, so gating its mount changes no output');
});
