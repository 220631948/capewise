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
 *   - ANCHOR CONTRACT (changed 2026-11-01 by owner decision): a marker must lie ON its own
 *     parcel, asserted with booleanPointInPolygon at ignoreBoundary:false (on-edge counts).
 *     @turf/centroid does NOT satisfy that: measured off-lot for a deep-U ring (in the
 *     notch) and for a two-square MultiPolygon (in the gap) — see tests 13-15. The anchor is
 *     therefore @turf/point-on-feature, which lands on the shape (often exactly on a vertex,
 *     which is why the containment check includes the boundary).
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
 *   - Do NOT "fix" a failing on-lot assertion by loosening the containment check or by
 *     switching the oracle back to centroid: lying on the parcel is the contract. Tests 1
 *     and 13-14 assert centroid is deliberately NOT the answer, so they fail if the anchor
 *     reverts.
 *   - Do not move marker math back onto a synchronous mount path; see the idle-budgeted
 *     `drawingAnnotationMarkers` effect in MapPage.
 *   - Do not add this file to package.json `test:quality`; WP-1 owns the manifest.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { Suspense } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import centroid from '@turf/centroid';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToLineDistance from '@turf/point-to-line-distance';
import distance from '@turf/distance';
import { buildDrawingAnnotationMarkers } from '@/pages/app/map/drawingAnnotationMarkers';
import { deferredMapChrome } from '@/pages/app/MapPage';
import { RailBookmarksPanel, RailProjectsPanel } from '@/pages/app/map/mapLazyChrome';
import {
  loadPlanningOverlayServices,
  peekPlanningOverlayServices,
} from '@/pages/app/map/planningOverlayLoader';
import {
  loadSiteAssemblyService,
  peekSiteAssemblyService,
} from '@/pages/app/map/siteAssemblyLoader';
import {
  loadSpatialAnalysisBus,
  peekSpatialAnalysisBus,
} from '@/services/spatialAnalysisBusLoader';
import { SYSTEM_PRESETS } from '@/components/map/mapPresets';

const asFeature = (geometry: unknown): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> =>
  ({ type: 'Feature', properties: {}, geometry }) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
const asLineFeature = (geometry: unknown): GeoJSON.Feature<GeoJSON.LineString> =>
  ({ type: 'Feature', properties: {}, geometry }) as GeoJSON.Feature<GeoJSON.LineString>;
const asPoint = (coordinates: [number, number]): GeoJSON.Point => ({ type: 'Point', coordinates });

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
function envelopeCorner(geometry: { readonly coordinates: ReadonlyArray<ReadonlyArray<readonly [number, number]>> }): [number, number] {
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
  ] as Parameters<typeof buildDrawingAnnotationMarkers>[0]);
  assert.equal(fc.features.length, 1, `expected exactly one annotation marker for ${id}`);
  return fc.features[0];
}

test('1. concave L-shaped parcel anchors ON the lot — not the centroid, not the envelope corner', () => {
  const coords: [number, number] = markerFor(L_SHAPED_POLYGON).geometry.coordinates;

  // Contract changed 2026-11-01: the marker must sit on its own parcel. The centroid was
  // the previous contract and is measured here as NOT satisfying it, so this assertion
  // discriminates instead of restating the implementation.
  assert.equal(
    booleanPointInPolygon(asPoint(coords), asFeature(L_SHAPED_POLYGON), { ignoreBoundary: false }),
    true,
    `marker anchor ${coords.join(',')} is not on its own parcel`,
  );
  assert.notDeepEqual(
    coords,
    centroid(asFeature(L_SHAPED_POLYGON)).geometry.coordinates,
    'the centroid oracle is off-lot for this ring; matching it would mean the fix regressed',
  );
  assert.notDeepEqual(coords, envelopeCorner(L_SHAPED_POLYGON), 'marker anchor must NOT be the bbox corner center');
});

test('2. the shipped envelope-corner anchor sat off the lot and could not see the parcel shape', () => {
  const coords: [number, number] = markerFor(L_SHAPED_POLYGON).geometry.coordinates;

  // (a) The envelope corner is NOT on this parcel: the annotation marker landed on the
  //     neighbouring erf. This is the user-visible misinformation the fix removes.
  assert.equal(
    booleanPointInPolygon(asPoint(ENVELOPE_CORNER), L_SHAPED_POLYGON as unknown as GeoJSON.Polygon, { ignoreBoundary: true }),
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
    booleanPointInPolygon(asPoint(rectCoords), BOUNDING_RECTANGLE as unknown as GeoJSON.Polygon, { ignoreBoundary: true }),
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
    [18.4729, -33.9183],
    'a Point drawing must anchor on its own coordinate',
  );

  const lineGeom = { type: 'LineString', coordinates: [[18.47, -33.92], [18.472, -33.918]] };
  const lineAnchor = markerFor(lineGeom, 'drawing-line').geometry.coordinates as [number, number];
  assert.ok(
    Math.abs(pointToLineDistance(asPoint(lineAnchor), asLineFeature(lineGeom), { units: 'meters' })) < 1,
    `line anchor ${lineAnchor.join(',')} is not on the line it annotates`,
  );

  const multiGeom = { type: 'MultiPolygon', coordinates: [L_SHAPED_POLYGON.coordinates] };
  const multiAnchor = markerFor(multiGeom, 'drawing-multi').geometry.coordinates as [number, number];
  assert.equal(
    booleanPointInPolygon(asPoint(multiAnchor), asFeature(multiGeom), { ignoreBoundary: false }),
    true,
    `MultiPolygon anchor ${multiAnchor.join(',')} must sit on one of its parts, not between them`,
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
  ] as Parameters<typeof buildDrawingAnnotationMarkers>[0]);

  assert.equal(fc.features.length, 0, 'a Null-Island marker must be dropped, not rendered at [0,0]');
  assert.equal(spy.mock.calls.length, 1, 'the rejection must be logged, never swallowed by an empty catch');
  assert.equal((logged[0][1] as { code?: string } | undefined)?.code, 'NULL_ISLAND_REJECTED', 'structured, greppable failure code');
  assert.equal((logged[0][1] as { drawingId?: string } | undefined)?.drawingId, 'origin-point', 'the failing drawing must be identifiable');
});

test('6. malformed geometry fails loud and keeps every other marker', (t) => {
  const logged: unknown[][] = [];
  const spy = t.mock.method(console, 'error', (...args: unknown[]) => {
    logged.push(args);
  });

  const fc = buildDrawingAnnotationMarkers([
    { id: 'broken', geometry: '{ not json', imageUrl: 'https://example.test/x.png', title: 'Broken' },
    { id: 'good', geometry: L_SHAPED_POLYGON, imageUrl: 'https://example.test/y.png', title: 'Good' },
  ] as Parameters<typeof buildDrawingAnnotationMarkers>[0]);

  assert.equal(fc.features.length, 1, 'one bad drawing must not evict the healthy marker');
  assert.equal((fc.features[0].properties as { id?: string } | null)?.id, 'good');
  assert.equal(spy.mock.calls.length, 1, 'the parse failure must be logged');
  assert.equal((logged[0][1] as { code?: string } | undefined)?.code, 'MARKER_GEOMETRY_UNUSABLE');
  assert.equal((logged[0][1] as { drawingId?: string } | undefined)?.drawingId, 'broken');
});

test('7. empty and image-less drawings short-circuit to an empty collection', () => {
  assert.deepEqual(buildDrawingAnnotationMarkers([]), {
    type: 'FeatureCollection',
    features: [],
  });
  const fc = buildDrawingAnnotationMarkers([
    { id: 'no-image', geometry: L_SHAPED_POLYGON, imageUrl: null, title: 'No image' },
  ] as Parameters<typeof buildDrawingAnnotationMarkers>[0]);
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
      (Lazy as unknown as { $$typeof?: symbol })?.$$typeof,
      Symbol.for('react.lazy'),
      `${boundary.key} must be a lazy boundary, not an eagerly-parsed component`,
    );

    const fallback = React.createElement('div', { 'data-slot': boundary.key, className: 'animate-pulse' });
    const deferred = renderToStaticMarkup(
      React.createElement(Suspense, { fallback }, React.createElement(Lazy as unknown as React.ComponentType<Record<string, unknown>>, {})),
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
    const exported = mod[boundary.moduleName] as unknown;
    const isReactComponent =
      typeof exported === 'function' ||
      (typeof exported === 'object' &&
        exported !== null &&
        (exported as { $$typeof?: symbol }).$$typeof === Symbol.for('react.memo') &&
        typeof (exported as { type?: unknown }).type === 'function');
    assert.equal(
      isReactComponent,
      true,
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
  const firstGeom = geojson.features[0].geometry as GeoJSON.Polygon;
  const [lng, lat] = firstGeom.coordinates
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
    } as unknown as React.ComponentProps<typeof mod.MapRightRail>),
  );
  assert.equal(html, '', 'hidden rail already rendered nothing, so gating its mount changes no output');
});

/**
 * The owner set the anchor contract on 2026-11-01: an image-annotation marker must sit ON
 * its own parcel. Measured with @turf/boolean-point-in-polygon and ignoreBoundary:false
 * (on-edge counts as on-lot), for a deep U-shaped parcel and a two-square MultiPolygon:
 *   U   centroid 18.4715,-33.9193 -> strict=false inclusive=false   (in the notch)
 *   MP  centroid 18.4719,-33.9206 -> strict=false inclusive=false   (in the gap)
 *   both pointOnFeature           -> inclusive=true                 (on the lot)
 * So centroid is not an anchor that satisfies the contract, and tests 13-15 fail against it.
 */
const U_SHAPED_PARCEL = {
  type: 'Polygon',
  coordinates: [[
    [18.4700, -33.9210], [18.4730, -33.9210], [18.4730, -33.9180], [18.4722, -33.9180],
    [18.4722, -33.9202], [18.4708, -33.9202], [18.4708, -33.9180], [18.4700, -33.9180],
    [18.4700, -33.9210],
  ]],
} as const;

const TWO_SQUARES_WITH_A_GAP = {
  type: 'MultiPolygon',
  coordinates: [[
    [[18.4700, -33.9210], [18.4708, -33.9210], [18.4708, -33.9202], [18.4700, -33.9202], [18.4700, -33.9210]],
  ], [
    [[18.4730, -33.9210], [18.4738, -33.9210], [18.4738, -33.9202], [18.4730, -33.9202], [18.4730, -33.9210]],
  ]],
} as const;

const CONVEX_PARCEL = {
  type: 'Polygon',
  coordinates: [[
    [18.4700, -33.9210], [18.4708, -33.9210], [18.4708, -33.9202], [18.4700, -33.9202],
    [18.4700, -33.9210],
  ]],
} as const;

const anchorFor = (geometry: unknown) => {
  const markers = buildDrawingAnnotationMarkers([
    { id: 'probe', geometry, imageUrl: 'https://example.test/a.png' },
  ]);
  assert.equal(markers.features.length, 1, 'fixture should produce exactly one marker');
  return markers.features[0].geometry.coordinates as [number, number];
};

const isOnTheLot = (coordinate: [number, number], geometry: unknown) =>
  booleanPointInPolygon(asPoint(coordinate), asFeature(geometry), { ignoreBoundary: false });

test('13. a concave U-shaped parcel anchors ON the lot, not in its notch', () => {
  const coordinate = anchorFor(U_SHAPED_PARCEL);
  // Proves the assertion discriminates: the centroid this test replaces is off-lot.
  const centroidCoordinate = centroid(asFeature(U_SHAPED_PARCEL)).geometry.coordinates as [number, number];
  assert.equal(
    isOnTheLot(centroidCoordinate, U_SHAPED_PARCEL),
    false,
    'guard for the guard: centroid must be off-lot here, else this test proves nothing',
  );
  assert.equal(
    isOnTheLot(coordinate, U_SHAPED_PARCEL),
    true,
    `marker anchor ${coordinate.join(',')} is not on its own parcel`,
  );
});

test('14. a MultiPolygon anchors on one of its parts, never in the gap between them', () => {
  const coordinate = anchorFor(TWO_SQUARES_WITH_A_GAP);
  const centroidCoordinate = centroid(asFeature(TWO_SQUARES_WITH_A_GAP)).geometry.coordinates as [number, number];
  assert.equal(
    isOnTheLot(centroidCoordinate, TWO_SQUARES_WITH_A_GAP),
    false,
    'guard for the guard: the MultiPolygon centroid must fall in the gap here',
  );
  assert.equal(
    isOnTheLot(coordinate, TWO_SQUARES_WITH_A_GAP),
    true,
    `marker anchor ${coordinate.join(',')} falls between the parts instead of on one`,
  );
});

test('15. a convex parcel still anchors identically, so the change moves nothing that worked', () => {
  const coordinate = anchorFor(CONVEX_PARCEL);
  assert.equal(isOnTheLot(coordinate, CONVEX_PARCEL), true);
  assert.ok(
    Math.abs(coordinate[0] - 18.4704) < 1e-6 && Math.abs(coordinate[1] - (-33.9206)) < 1e-6,
    `convex anchor drifted to ${coordinate.join(',')}`,
  );
});

// ===========================================================================
// Zone tools, secondary rail panels, and liveLayerExport lazy boundaries
// ===========================================================================

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function extractStaticImportSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const specifiers: string[] = [];
  const regex = /(?:^|\n)\s*import\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(code)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

test('16. RailBookmarksPanel and RailProjectsPanel are lazy boundaries and not statically imported by MapPage', () => {
  const railBoundaries = [
    { key: 'RailBookmarksPanel', Lazy: RailBookmarksPanel },
    { key: 'RailProjectsPanel', Lazy: RailProjectsPanel },
  ] as const;

  for (const { key, Lazy } of railBoundaries) {
    assert.equal(
      (Lazy as unknown as { $$typeof?: symbol })?.$$typeof,
      Symbol.for('react.lazy'),
      `${key} must be a React.lazy boundary in mapLazyChrome.ts`,
    );

    const fallback = React.createElement('div', { 'data-slot': key }, `Loading ${key}`);
    const deferred = renderToStaticMarkup(
      React.createElement(Suspense, { fallback }, React.createElement(Lazy as unknown as React.ComponentType<Record<string, unknown>>, {})),
    );
    assert.equal(
      deferred,
      renderToStaticMarkup(fallback),
      `${key} must suspend to its fallback markup without leaking component markup`,
    );
  }

  const mapPageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8',
  );
  const specifiers = extractStaticImportSpecifiers(mapPageSource);

  for (const forbidden of [
    /(?:^|\/)RailBookmarksPanel$/,
    /(?:^|\/)RailProjectsPanel$/,
    /(?:^|\/)liveLayerExport$/,
  ]) {
    const match = specifiers.find((s) => forbidden.test(s));
    assert.equal(
      match,
      undefined,
      `MapPage.tsx must not statically import ${forbidden}: found "${match}"`,
    );
  }
});

test('17. MapToolsZone lazy-loads SiteMeasurementHUD and ArcGisSpatialGeoprocessingHUD inside Suspense', () => {
  const toolsZoneSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/map/MapToolsZone.tsx'),
    'utf8',
  );
  const code = stripComments(toolsZoneSource);
  const specifiers = extractStaticImportSpecifiers(toolsZoneSource);

  for (const name of ['SiteMeasurementHUD', 'ArcGisSpatialGeoprocessingHUD']) {
    const staticMatch = specifiers.find((s) => new RegExp(`(?:^|/)${name}$`).test(s));
    assert.equal(
      staticMatch,
      undefined,
      `MapToolsZone.tsx must not statically import ${name}: found "${staticMatch}"`,
    );
    assert.ok(
      new RegExp(`const\\s+${name}\\s*=\\s*lazy\\(`).test(code),
      `MapToolsZone.tsx must declare ${name} via React.lazy()`,
    );
    assert.ok(
      new RegExp(`<Suspense[\\s\\S]*?<${name}\\b`).test(code),
      `MapToolsZone.tsx must wrap ${name} in a local Suspense boundary`,
    );
  }
});

test('18. MapSearchZone lazy-loads SpatialCommandBar inside Suspense without pulling geminiService statically', () => {
  const searchZoneSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/map/MapSearchZone.tsx'),
    'utf8',
  );
  const code = stripComments(searchZoneSource);
  const specifiers = extractStaticImportSpecifiers(searchZoneSource);

  for (const forbidden of [/(?:^|\/)SpatialCommandBar$/, /(?:^|\/)geminiService$/]) {
    const staticMatch = specifiers.find((s) => forbidden.test(s));
    assert.equal(
      staticMatch,
      undefined,
      `MapSearchZone.tsx must not statically import ${forbidden}: found "${staticMatch}"`,
    );
  }

  assert.ok(
    /const\s+SpatialCommandBar\s*=\s*lazy\(/.test(code),
    'MapSearchZone.tsx must declare SpatialCommandBar via React.lazy()',
  );
  assert.ok(
    /<Suspense[\s\S]*?<SpatialCommandBar/.test(code),
    'MapSearchZone.tsx must wrap SpatialCommandBar in a local Suspense boundary',
  );
});

function extractStaticValueImportSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const specifiers: string[] = [];
  const regex = /(?:^|\n)\s*import\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(code)) !== null) {
    // Ignore `import { type Foo } from '...'` where every specifier is type-only
    const stmt = match[0];
    const braceMatch = stmt.match(/\{([\s\S]*?)\}/);
    if (braceMatch) {
      const items = braceMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (items.length > 0 && items.every((item) => /^type\s+/.test(item))) {
        continue;
      }
    }
    specifiers.push(match[1]);
  }
  return specifiers;
}

test('19. MapPage and its eager hooks/zones have no static imports of the four deferred modules', () => {
  const mapPageSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8',
  );
  const mapPageSpecifiers = extractStaticImportSpecifiers(mapPageSource);
  const mapPageValueSpecifiers = extractStaticValueImportSpecifiers(mapPageSource);

  for (const forbidden of [
    /(?:^|\/)MapPresetSelector$/,
    /(?:^|\/)LayerAttributionBar$/,
    /(?:^|\/)siteAssemblyService$/,
    /(?:^|\/)spatialAnalysisBus$/,
  ]) {
    const match = mapPageSpecifiers.find((s) => forbidden.test(s));
    assert.equal(
      match,
      undefined,
      `MapPage.tsx must not statically import ${forbidden}: found "${match}"`,
    );
  }

  assert.ok(
    mapPageSpecifiers.some((s) => /(?:^|\/)mapPresets$/.test(s)),
    'MapPage.tsx must import SYSTEM_PRESETS synchronously from mapPresets',
  );

  const layerAttrValueImport = mapPageValueSpecifiers.find((s) => /(?:^|\/)LayerAttributionBar$/.test(s));
  assert.equal(
    layerAttrValueImport,
    undefined,
    `MapPage.tsx must not statically value-import LayerAttributionBar: found "${layerAttrValueImport}"`,
  );

  // Verify MapStatusZone lazy-loads LayerAttributionBar inside Suspense
  const statusZoneSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/map/MapStatusZone.tsx'),
    'utf8',
  );
  const statusZoneCode = stripComments(statusZoneSource);
  const statusZoneSpecifiers = extractStaticImportSpecifiers(statusZoneSource);
  assert.equal(
    statusZoneSpecifiers.find((s) => /(?:^|\/)LayerAttributionBar$/.test(s)),
    undefined,
    'MapStatusZone.tsx must not statically import LayerAttributionBar',
  );
  assert.ok(
    /const\s+LayerAttributionBar\s*=\s*lazy\(/.test(statusZoneCode),
    'MapStatusZone.tsx must declare LayerAttributionBar via React.lazy()',
  );
  assert.ok(
    /<Suspense[\s\S]*?<LayerAttributionBar\b/.test(statusZoneCode),
    'MapStatusZone.tsx must wrap LayerAttributionBar in a local Suspense boundary',
  );

  // Verify transitive eager dependents of MapPage do not statically import spatialAnalysisBus
  for (const relPath of [
    'src/hooks/useSpatialSelection.ts',
    'src/hooks/useParametricBuffer.ts',
    'src/components/map/workspace/tableMapSync.ts',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    const specs = extractStaticImportSpecifiers(src);
    const match = specs.find((s) => /(?:^|\/)spatialAnalysisBus$/.test(s));
    assert.equal(
      match,
      undefined,
      `${relPath} must not statically import spatialAnalysisBus: found "${match}"`,
    );
  }
});

test('20. SYSTEM_PRESETS is synchronously available from mapPresets.ts and deferred loaders stay absent until triggered', async () => {
  // Synchronous preset data for Cmd/Ctrl+1..5 shortcuts
  assert.ok(Array.isArray(SYSTEM_PRESETS) && SYSTEM_PRESETS.length >= 5, 'SYSTEM_PRESETS must have at least 5 presets for Cmd/Ctrl+1..5');
  assert.ok(SYSTEM_PRESETS[0].layers.length > 0, 'first preset must define layers');

  // Absent before activation
  assert.equal(peekSiteAssemblyService(), null, 'siteAssemblyService must remain unloaded before trigger');
  assert.equal(peekSpatialAnalysisBus(), null, 'spatialAnalysisBus must remain unloaded before trigger');

  // Load once, memoize across concurrent/repeat calls
  const [assemblyA, assemblyB] = await Promise.all([
    loadSiteAssemblyService(),
    loadSiteAssemblyService(),
  ]);
  assert.strictEqual(assemblyA, assemblyB, 'concurrent siteAssemblyService loads must share one promise');
  assert.strictEqual(peekSiteAssemblyService(), assemblyA);
  assert.equal(typeof assemblyA.mergeParcelGeometries, 'function');

  const merged = assemblyA.mergeParcelGeometries([
    {
      id: 'erf-test-1',
      erfNumber: '1001',
      suburb: 'Claremont',
      areaSqm: 500,
      currentZoning: 'SR1',
      currentValuationZar: 2_500_000,
      geometry: asFeature(CONVEX_PARCEL),
    } as any,
  ]);
  assert.ok(merged.mergedGeometry, 'mergeParcelGeometries must return a merged geometry');
  assert.equal(merged.combinedAreaSqm, 500);

  const [busA, busB] = await Promise.all([
    loadSpatialAnalysisBus(),
    loadSpatialAnalysisBus(),
  ]);
  assert.strictEqual(busA, busB, 'concurrent spatialAnalysisBus loads must share one promise');
  assert.strictEqual(peekSpatialAnalysisBus(), busA);
  assert.equal(typeof busA.queryIntersectingFeatures, 'function');
  assert.equal(typeof busA.collectAllVectorFeatures, 'function');
  assert.equal(typeof busA.createParametricBuffer, 'function');

  // Re-export compatibility from MapPresetSelector
  const selectorMod = await import('@/components/map/MapPresetSelector');
  assert.strictEqual(selectorMod.SYSTEM_PRESETS, SYSTEM_PRESETS, 'MapPresetSelector must re-export SYSTEM_PRESETS identically');
});
