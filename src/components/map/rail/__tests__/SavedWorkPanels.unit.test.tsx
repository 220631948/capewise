/**
 * ============================================================
 * FILE: src/components/map/rail/__tests__/SavedWorkPanels.unit.test.tsx
 * PURPOSE:
 *   Unit and SSR-markup tests for the inline LeftDiscoveryRail saved-work
 *   panels (RailBookmarksPanel, RailProjectsPanel), the pure geometry anchor
 *   helpers (savedWorkGeometry.ts), and the header WatchlistAlertsPopover
 *   wiring in AppLayout.
 *
 * RESPONSIBILITIES:
 *   - Verify extractGeometryAnchor handles Point, LineString, Polygon,
 *     MultiPolygon, serialized JSON, and rejects Null Island [0, 0]
 *   - Verify extractBookmarkTarget resolves mapState and featureRef targets
 *   - Verify RailBookmarksPanel renders bookmarks, saved maps, search,
 *     Add New Bookmark, 44px targets, focus-visible rings, and states
 *   - Verify RailProjectsPanel renders drawings, annotations, search,
 *     44px targets, focus-visible rings, and states
 *   - Verify no banned color tokens or raw hex classes appear in panel markup
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for LeftDiscoveryRail inline panels and AppLayout alerts popover.
 *   Runs directly under `tsx --test` with zero browser or Firebase requirements.
 *
 * KEY ELEMENTS:
 *   - extractGeometryAnchor / extractBookmarkTarget tests
 *   - RailBookmarksPanel & RailProjectsPanel renderToStaticMarkup assertions
 *   - AppLayout WatchlistAlertsPopover wiring assertion
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server (renderToStaticMarkup)
 *   - @/components/map/rail/savedWorkGeometry
 *   - @/components/map/rail/RailBookmarksPanel
 *   - @/components/map/rail/RailProjectsPanel
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town WGS84 fixtures and React props
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - Uses Cape Town [lng, lat] coordinates (EPSG:4326) throughout
 *
 * AI AGENT NOTES:
 *   - Keep tests pure and free of live Firestore/browser dependencies
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildCameraHandoff,
  buildErfLookupHandoff,
  buildParcelFocusHandoff,
  hasMapHandoffIntent,
  resolveMapHandoff,
} from '@/lib/mapNavigationState';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractBookmarkTarget,
  extractGeometryAnchor,
} from '@/components/map/rail/savedWorkGeometry';
import { RailBookmarksPanel } from '@/components/map/rail/RailBookmarksPanel';
import { RailProjectsPanel } from '@/components/map/rail/RailProjectsPanel';
import type { Bookmark } from '@/hooks/useBookmarks';
import type { SavedMap } from '@/hooks/useSavedMaps';
import type { Drawing } from '@/hooks/useDrawings';
import type { Annotation } from '@/hooks/useAnnotations';

const SAMPLE_BOOKMARK: Bookmark = {
  id: 'bm-1',
  ownerUid: 'user-1',
  tenantId: 'tenant-1',
  label: 'Camps Bay Erf 1234',
  type: 'map-state',
  mapState: { lng: 18.3775, lat: -33.9508, zoom: 17 },
  projectId: null,
  sourceRefs: ['cadastre'],
  notes: 'Corner lot with ocean views',
  createdAt: null,
  updatedAt: null,
};

const SAMPLE_SAVED_MAP: SavedMap = {
  id: 'sm-1',
  ownerUid: 'user-1',
  tenantId: 'tenant-1',
  projectId: null,
  title: 'CBD Zoning & Heritage Study',
  description: 'Overlay of zoning and heritage layers',
  viewport: {
    longitude: 18.4241,
    latitude: -33.9249,
    zoom: 15.2,
    pitch: 0,
    bearing: 0,
  },
  visibleLayers: ['cadastre', 'zoning', 'heritage'],
  activeFilters: {},
  selectedParcelId: '1234',
  compareTrayIds: [],
  createdAt: null,
  updatedAt: null,
};

const SAMPLE_DRAWING: Drawing = {
  id: 'dr-1',
  ownerUid: 'user-1',
  projectId: 'proj-1',
  parcelId: 'erf-1234',
  title: '500m Transit Catchment',
  geometryType: 'Polygon',
  geometry: {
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
  },
  style: {
    strokeColor: '#0e98d9',
    strokeWidth: 2,
    fillColor: '#0e98d9',
    fillOpacity: 0.2,
  },
  privacy: 'private',
  sourceRefs: [],
  createdAt: null,
  updatedAt: null,
};

const SAMPLE_ANNOTATION: Annotation = {
  id: 'an-1',
  ownerUid: 'user-1',
  tenantId: 'tenant-1',
  projectId: 'proj-1',
  parcelId: 'erf-1234',
  targetType: 'drawing',
  targetId: 'dr-1',
  title: 'Height restriction note',
  body: 'Confirm SR1 maximum height before submission',
  geometry: { type: 'Point', coordinates: [18.471, -33.919] },
  sourceRefs: [],
  createdAt: null,
  updatedAt: null,
};

test('extractGeometryAnchor: resolves Point, LineString, Polygon, MultiPolygon, and JSON string', () => {
  assert.deepEqual(
    extractGeometryAnchor({ type: 'Point', coordinates: [18.4241, -33.9249] }),
    [18.4241, -33.9249],
  );

  const lineAnchor = extractGeometryAnchor({
    type: 'LineString',
    coordinates: [
      [18.47, -33.92],
      [18.472, -33.918],
    ],
  });
  assert.ok(lineAnchor && lineAnchor[0] > 18.4 && lineAnchor[1] < -33.9);

  const polyAnchor = extractGeometryAnchor(JSON.stringify(SAMPLE_DRAWING.geometry));
  assert.ok(polyAnchor && polyAnchor[0] >= 18.47 && polyAnchor[0] <= 18.472);
  assert.ok(polyAnchor && polyAnchor[1] <= -33.918 && polyAnchor[1] >= -33.92);
});

test('extractGeometryAnchor: rejects Null Island [0, 0] and malformed payloads', () => {
  assert.equal(extractGeometryAnchor({ type: 'Point', coordinates: [0, 0] }), null);
  assert.equal(extractGeometryAnchor('{ not-json'), null);
  assert.equal(extractGeometryAnchor(null), null);
  assert.equal(extractGeometryAnchor({ type: 'Point', coordinates: [200, -33] }), null);
});

test('extractBookmarkTarget: resolves mapState and featureRef, rejects Null Island', () => {
  assert.deepEqual(extractBookmarkTarget(SAMPLE_BOOKMARK), {
    center: [18.3775, -33.9508],
    zoom: 17,
  });

  assert.deepEqual(
    extractBookmarkTarget({
      featureRef: { center: { lng: 18.4241, lat: -33.9249 } },
    }),
    { center: [18.4241, -33.9249], zoom: 17 },
  );

  assert.equal(
    extractBookmarkTarget({
      mapState: { lng: 0, lat: 0, zoom: 14 },
    }),
    null,
  );
});

test('extractBookmarkTarget: preserves valid activeLayers and omits field for legacy bookmarks', () => {
  assert.deepEqual(
    extractBookmarkTarget({
      mapState: {
        lng: 18.4241,
        lat: -33.9249,
        zoom: 15,
        activeLayers: ['cadastre', ' flood_risk ', 'cadastre', ''],
      },
    }),
    {
      center: [18.4241, -33.9249],
      zoom: 15,
      activeLayers: ['cadastre', 'flood_risk'],
    },
  );

  assert.deepEqual(
    extractBookmarkTarget({
      mapState: {
        lng: 18.4241,
        lat: -33.9249,
        zoom: 15,
        activeLayers: [],
      },
    }),
    {
      center: [18.4241, -33.9249],
      zoom: 15,
      activeLayers: [],
    },
  );

  // Legacy bookmark without activeLayers omits activeLayers completely
  const legacyTarget = extractBookmarkTarget({
    mapState: { lng: 18.4241, lat: -33.9249, zoom: 15 },
  });
  assert.ok(legacyTarget);
  assert.equal('activeLayers' in legacyTarget, false);

  // Malformed non-string array entries are ignored rather than wiping layers
  const malformedTarget = extractBookmarkTarget({
    mapState: {
      lng: 18.4241,
      lat: -33.9249,
      zoom: 15,
      activeLayers: [null as unknown as string, 42 as unknown as string],
    },
  });
  assert.ok(malformedTarget);
  assert.equal('activeLayers' in malformedTarget, false);
});

test('RailBookmarksPanel: renders bookmarks, saved maps, search, and 44px controls with canonical tokens', () => {
  const html = renderToStaticMarkup(
    React.createElement(RailBookmarksPanel, {
      bookmarks: [SAMPLE_BOOKMARK],
      savedMaps: [SAMPLE_SAVED_MAP],
      onAddBookmark: () => {},
      onFocusBookmark: () => {},
      onRenameBookmark: async () => {},
      onDeleteBookmark: async () => {},
      onRestoreSavedMap: () => {},
      onRenameSavedMap: async () => {},
      onDeleteSavedMap: async () => {},
    }),
  );

  assert.ok(html.includes('Add New Bookmark'));
  assert.ok(html.includes('Camps Bay Erf 1234'));
  assert.ok(html.includes('CBD Zoning &amp; Heritage Study'));
  assert.ok(html.includes('3 layers'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('focus-visible:ring-focus-ring'));
  assert.ok(html.includes('Rename bookmark Camps Bay Erf 1234'));
  assert.ok(html.includes('Delete bookmark Camps Bay Erf 1234'));
  assert.ok(html.includes('Rename saved map CBD Zoning &amp; Heritage Study'));
  assert.ok(html.includes('Delete saved map CBD Zoning &amp; Heritage Study'));
  // Token discipline: no raw slate/zinc/indigo/white/black surface utilities
  assert.equal(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(html), false);
});

test('RailBookmarksPanel: renders empty and error states', () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(RailBookmarksPanel, {
      bookmarks: [],
      savedMaps: [],
      onAddBookmark: () => {},
      onFocusBookmark: () => {},
      onRenameBookmark: async () => {},
      onDeleteBookmark: async () => {},
      onRestoreSavedMap: () => {},
      onRenameSavedMap: async () => {},
      onDeleteSavedMap: async () => {},
    }),
  );
  assert.ok(emptyHtml.includes('No saved bookmarks or maps yet'));

  const errorHtml = renderToStaticMarkup(
    React.createElement(RailBookmarksPanel, {
      bookmarks: [],
      savedMaps: [],
      bookmarksError: 'Firestore unavailable',
      onAddBookmark: () => {},
      onFocusBookmark: () => {},
      onRenameBookmark: async () => {},
      onDeleteBookmark: async () => {},
      onRestoreSavedMap: () => {},
      onRenameSavedMap: async () => {},
      onDeleteSavedMap: async () => {},
      onRetryBookmarks: () => {},
    }),
  );
  assert.ok(errorHtml.includes('Firestore unavailable'));
  assert.ok(errorHtml.includes('Retry'));
});

test('RailProjectsPanel: renders drawings and annotations with focus and delete controls', () => {
  const html = renderToStaticMarkup(
    React.createElement(RailProjectsPanel, {
      drawings: [SAMPLE_DRAWING],
      annotations: [SAMPLE_ANNOTATION],
      onFocusDrawing: () => {},
      onDeleteDrawing: async () => {},
      onFocusAnnotation: () => {},
      onDeleteAnnotation: async () => {},
    }),
  );

  assert.ok(html.includes('500m Transit Catchment'));
  assert.ok(html.includes('Polygon'));
  assert.ok(html.includes('Height restriction note'));
  assert.ok(html.includes('Confirm SR1 maximum height before submission'));
  assert.ok(html.includes('Delete drawing 500m Transit Catchment'));
  assert.ok(html.includes('Delete annotation Height restriction note'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('focus-visible:ring-focus-ring'));
  assert.equal(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(html), false);
});

test('AppLayout and App.tsx contracts: alerts popover wired and legacy routes preserved', () => {
  const appLayoutSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/layouts/AppLayout.tsx'),
    'utf8',
  );
  assert.ok(appLayoutSrc.includes('<WatchlistAlertsPopover'));
  assert.equal(appLayoutSrc.includes("onClick={() => navigate('/app/watchlists')}"), false);

  const popoverSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/layout/WatchlistAlertsPopover.tsx'),
    'utf8',
  );
  assert.ok(popoverSrc.includes('useWatchlists'));
  assert.ok(popoverSrc.includes('markMatchLogRead'));
  assert.ok(popoverSrc.includes('queryErfNumber'));
  assert.equal(popoverSrc.includes('focusErf'), false);
  assert.ok(popoverSrc.includes("navigate('/app/watchlists')"));
  assert.equal(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(popoverSrc), false);

  const appRoutesSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8',
  );
  for (const route of ['library', 'drawings', 'annotations', 'bookmarks', 'watchlists', 'saved-maps']) {
    assert.ok(appRoutesSrc.includes(route), `Expected legacy route "${route}" to remain mounted in App.tsx`);
  }
});

test('Map handoff contract: watchlist alerts, non-enriched bookmarks, and deals resolve without demo parcel substitution', () => {
  // Watchlist alert handoff -> live lookup_erf with erfNumber + allotmentArea
  const alertState = buildErfLookupHandoff({
    erfNumber: '8821',
    allotmentArea: 'Sea Point',
  });
  const alertResolved = resolveMapHandoff(alertState);
  assert.equal(hasMapHandoffIntent(alertState), true);
  assert.deepEqual(alertResolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '8821',
    allotmentArea: 'Sea Point',
  });

  // Non-enriched bookmark handoff -> camera-only pan, never wcgp-1029
  const bookmarkState = buildCameraHandoff({
    center: [18.4241, -33.9249],
    zoom: 16,
  });
  const bookmarkResolved = resolveMapHandoff(bookmarkState);
  assert.equal(hasMapHandoffIntent(bookmarkState), true);
  assert.deepEqual(bookmarkResolved.intent, {
    mode: 'camera',
    center: [18.4241, -33.9249],
    zoom: 16,
  });

  // Verified short numeric ERF focus -> preserves caller parcel without matching wcgp-1029
  const parcelState = buildParcelFocusHandoff({
    parcel: {
      id: '29',
      erfNumber: '29',
      allotmentArea: 'Gardens',
      suburb: 'Gardens',
      center: { lng: 18.4112, lat: -33.931 },
    },
  });
  const parcelResolved = resolveMapHandoff(parcelState);
  assert.equal(parcelResolved.intent?.mode, 'focus_parcel');
  if (parcelResolved.intent?.mode === 'focus_parcel') {
    assert.equal(parcelResolved.intent.parcel.id, '29');
    assert.equal(parcelResolved.intent.parcel.suburb, 'Gardens');
  }
});
