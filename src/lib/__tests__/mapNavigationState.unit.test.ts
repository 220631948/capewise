/**
 * ============================================================
 * FILE: src/lib/__tests__/mapNavigationState.unit.test.ts
 * PURPOSE:
 *   Behavioral unit tests for the typed /app/map handoff contract, builder
 *   functions, pure resolver (resolveMapHandoff), cold-mount guard
 *   (hasMapHandoffIntent), and strict demo fixture hydration rules.
 *
 * RESPONSIBILITIES:
 *   - Verify camera, lookup_erf, and focus_parcel builders and resolution
 *   - Verify short numeric ERF IDs never collide with demo fixture wcgp-1029
 *   - Verify explicit wcgp-* demo hydration requires isVerifiedDemoFixture: true
 *   - Verify legacy router state payloads normalize safely without demo fallback
 *   - Verify EPSG:4326 [lng, lat] validation and Null Island rejection
 *
 * ARCHITECTURE ROLE:
 *   Pure Node test suite (node:test) running without DOM or Firestore mocks.
 *
 * KEY ELEMENTS:
 *   - Tests for buildCameraHandoff, buildErfLookupHandoff, buildParcelFocusHandoff
 *   - Tests for resolveMapHandoff, hasMapHandoffIntent, hydrateVerifiedDemoParcel
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/mapNavigationState
 *   - @/types/domain (ParcelRecord)
 *
 * DATA FLOW:
 *   Input:
 *     Typed builder payloads and legacy router-state objects
 *   Output:
 *     Assertions on ResolvedMapHandoff, MapHandoffIntent, and ParcelRecord fields
 *
 * CHANGE NOTES:
 *   - Runs fast in Node via `npx tsx --test` with zero browser or network mocks
 *
 * AI AGENT NOTES:
 *   - Never relax short numeric ERF or wcgp-1029 isolation assertions
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraHandoff,
  buildErfLookupHandoff,
  buildParcelFocusHandoff,
  extractValidLngLat,
  hasMapHandoffIntent,
  hydrateVerifiedDemoParcel,
  normalizeErfLookupNumber,
  parseMap3DQueryIntent,
  resolveMapHandoff,
} from '@/lib/mapNavigationState';
import type { ParcelRecord } from '@/types/domain';

test('buildCameraHandoff + resolveMapHandoff: non-enriched bookmark pans camera without selecting a parcel', () => {
  const navState = buildCameraHandoff({
    center: [18.4241, -33.9249],
    zoom: 15.5,
  });
  const resolved = resolveMapHandoff(navState);

  assert.equal(hasMapHandoffIntent(navState), true);
  assert.deepEqual(resolved.intent, {
    mode: 'camera',
    center: [18.4241, -33.9249],
    zoom: 15.5,
  });
});

test('buildErfLookupHandoff + resolveMapHandoff: watchlist alert resolves to live lookup_erf intent', () => {
  const navState = buildErfLookupHandoff({
    erfNumber: 'Erf 8821',
    allotmentArea: 'Sea Point',
  });
  const resolved = resolveMapHandoff(navState);

  assert.equal(hasMapHandoffIntent(navState), true);
  assert.deepEqual(resolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '8821',
    allotmentArea: 'Sea Point',
  });
});

test('buildErfLookupHandoff + resolveMapHandoff: deal fallback preserves optional fallbackCenter and never uses Cafda Village', () => {
  const navState = buildErfLookupHandoff({
    erfNumber: '4490',
    parcelId: 'cct-4490',
    address: '12 Kloof Nek Road, Gardens',
    fallbackCenter: [18.4062, -33.9301],
    fallbackZoom: 17,
  });
  const resolved = resolveMapHandoff(navState);

  assert.deepEqual(resolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '4490',
    parcelId: 'cct-4490',
    address: '12 Kloof Nek Road, Gardens',
    fallbackCenter: [18.4062, -33.9301],
    fallbackZoom: 17,
  });
});

test('buildErfLookupHandoff: empty erfNumber with valid fallbackCenter degrades to camera mode', () => {
  const navState = buildErfLookupHandoff({
    erfNumber: '   ',
    fallbackCenter: [18.4112, -33.931],
    fallbackZoom: 16,
  });
  const resolved = resolveMapHandoff(navState);

  assert.deepEqual(resolved.intent, {
    mode: 'camera',
    center: [18.4112, -33.931],
    zoom: 16,
  });
});

test('buildParcelFocusHandoff: short numeric ERF IDs (9, 29, 1029) never hydrate wcgp-1029', () => {
  for (const shortId of ['9', '29', '1029']) {
    const callerParcel: ParcelRecord = {
      id: shortId,
      erfNumber: shortId,
      allotmentArea: 'Claremont',
      suburb: 'Claremont',
      address: `10 Main Road, Claremont (Erf ${shortId})`,
      zoning: 'GB5',
      center: { lng: 18.464, lat: -33.9805 },
    };

    const navState = buildParcelFocusHandoff({ parcel: callerParcel });
    const resolved = resolveMapHandoff(navState);

    assert.equal(resolved.intent?.mode, 'focus_parcel');
    if (resolved.intent?.mode === 'focus_parcel') {
      assert.equal(resolved.intent.parcel.id, shortId);
      assert.equal(resolved.intent.parcel.erfNumber, shortId);
      assert.equal(resolved.intent.parcel.suburb, 'Claremont');
      assert.equal(resolved.intent.parcel.zoning, 'GB5');
      assert.notEqual(resolved.intent.parcel.id, 'wcgp-1029');
      assert.notEqual(resolved.intent.parcel.suburb, 'Cafda Village, Retreat');
    }
  }
});

test('hydrateVerifiedDemoParcel: only hydrates exact wcgp-* ID when isVerifiedDemoFixture is true', () => {
  const demoInput: ParcelRecord = {
    id: 'wcgp-1029',
    erfNumber: '1029',
    allotmentArea: 'Cafda Village, Retreat',
    center: { lng: 18.472, lat: -34.058 },
  };

  // Explicit verified demo fixture -> hydrates geometry and zoning
  const hydrated = hydrateVerifiedDemoParcel(demoInput, true);
  assert.equal(hydrated.id, 'wcgp-1029');
  assert.equal(hydrated.zoning, 'SR1');
  assert.ok(hydrated.geometry);

  // Without isVerifiedDemoFixture: true -> untouched
  const unverified = hydrateVerifiedDemoParcel(demoInput, false);
  assert.equal(unverified.zoning, undefined);
  assert.equal(unverified.geometry, undefined);

  // Non-wcgp ID even with isVerifiedDemoFixture: true -> untouched
  const nonDemo: ParcelRecord = {
    id: '29',
    erfNumber: '29',
    allotmentArea: 'Green Point',
    center: { lng: 18.405, lat: -33.908 },
  };
  const untouched = hydrateVerifiedDemoParcel(nonDemo, true);
  assert.equal(untouched.id, '29');
  assert.equal(untouched.allotmentArea, 'Green Point');
  assert.equal(untouched.geometry, undefined);
});

test('resolveMapHandoff: normalizes legacy untyped router states safely without matching wcgp-1029', () => {
  // Legacy non-enriched bookmark: { focusErf: { center: bookmark.mapState } }
  const bookmarkResolved = resolveMapHandoff({
    focusErf: { center: { lng: 18.43, lat: -33.95, zoom: 14 } },
  });
  assert.deepEqual(bookmarkResolved.intent, {
    mode: 'camera',
    center: [18.43, -33.95],
    zoom: 14,
  });

  // Legacy DealDossierDrawer fallback: bare string focusErf
  const dealResolved = resolveMapHandoff({
    focusErf: '4567',
    coordinates: [18.45, -33.96],
  });
  assert.deepEqual(dealResolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '4567',
    parcelId: '4567',
    fallbackCenter: [18.45, -33.96],
  });

  // Legacy WatchlistAlertsPopover: focusErf without center or geometry
  const alertResolved = resolveMapHandoff({
    focusErf: { id: '7712', erfNumber: '7712', allotmentArea: 'Observatory' },
  });
  assert.deepEqual(alertResolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '7712',
    parcelId: '7712',
    allotmentArea: 'Observatory',
  });

  // Legacy WatchlistsPage: queryErfNumber
  const queryResolved = resolveMapHandoff({ queryErfNumber: 'Erf 3301' });
  assert.deepEqual(queryResolved.intent, {
    mode: 'lookup_erf',
    erfNumber: '3301',
  });

  // Legacy targetCoordinates only
  const coordsResolved = resolveMapHandoff({
    targetCoordinates: [18.4112, -33.931],
    targetZoom: 16,
  });
  assert.deepEqual(coordsResolved.intent, {
    mode: 'camera',
    center: [18.4112, -33.931],
    zoom: 16,
  });
});

test('resolveMapHandoff + extractValidLngLat: rejects Null Island [0, 0] and out-of-range coordinates', () => {
  assert.equal(extractValidLngLat([0, 0]), null);
  assert.equal(extractValidLngLat({ lng: 0, lat: 0 }), null);
  assert.equal(extractValidLngLat([181, -33.9]), null);
  assert.equal(extractValidLngLat([18.4, -95]), null);
  assert.equal(extractValidLngLat([Number.NaN, -33.9]), null);

  const nullIslandState = buildCameraHandoff({ center: [0, 0], zoom: 15 });
  assert.equal(resolveMapHandoff(nullIslandState).intent, null);
  assert.equal(hasMapHandoffIntent(nullIslandState), false);
});

test('hasMapHandoffIntent: guards cold-start profile defaults across all valid handoff and workspace states', () => {
  assert.equal(hasMapHandoffIntent(null), false);
  assert.equal(hasMapHandoffIntent(undefined), false);
  assert.equal(hasMapHandoffIntent({}), false);
  assert.equal(hasMapHandoffIntent({ queryErfNumber: '   ' }), false);

  assert.equal(hasMapHandoffIntent(buildCameraHandoff({ center: [18.42, -33.92] })), true);
  assert.equal(hasMapHandoffIntent(buildErfLookupHandoff({ erfNumber: '1234' })), true);
  assert.equal(hasMapHandoffIntent({ savedMapId: 'sm-1' }), true);
  assert.equal(hasMapHandoffIntent({ focusDrawing: { id: 'drw-1' } }), true);
});

test('resolveMapHandoff: preserves activateLayers, showBuffer, savedMapId, and focusDrawing alongside handoff', () => {
  const parcel: ParcelRecord = {
    id: 'cct-555',
    erfNumber: '555',
    allotmentArea: 'Woodstock',
    center: { lng: 18.445, lat: -33.927 },
  };
  const state = {
    ...buildParcelFocusHandoff({
      parcel,
      activateLayers: ['zonation_overlay', 'planning_floodlines'],
      showBuffer: true,
      targetCoordinates: [18.445, -33.927],
      targetZoom: 17,
    }),
    savedMapId: 'saved-view-9',
  };

  const resolved = resolveMapHandoff(state);
  assert.equal(resolved.showBuffer, true);
  assert.deepEqual(resolved.activateLayers, ['zonation_overlay', 'planning_floodlines']);
  assert.equal(resolved.savedMapId, 'saved-view-9');
  assert.equal(resolved.intent?.mode, 'focus_parcel');
});

test('normalizeErfLookupNumber: strips Erf prefixes cleanly without fabricating fallback IDs', () => {
  assert.equal(normalizeErfLookupNumber('Erf 1029'), '1029');
  assert.equal(normalizeErfLookupNumber('erf-4410'), '4410');
  assert.equal(normalizeErfLookupNumber('  29  '), '29');
  assert.equal(normalizeErfLookupNumber(''), '');
  assert.equal(normalizeErfLookupNumber(undefined), '');
});

test('buildParcelFocusHandoff + resolveMapHandoff: preserves viewMode and drawerTab for 3D massing handoffs', () => {
  const parcel: ParcelRecord = {
    id: 'cct-901',
    erfNumber: '901',
    allotmentArea: 'Sea Point',
    center: { lng: 18.388, lat: -33.918 },
  };
  const state = buildParcelFocusHandoff({
    parcel,
    viewMode: '3d',
    drawerTab: 'massing3d',
  });
  const resolved = resolveMapHandoff(state);
  assert.equal(resolved.intent?.mode, 'focus_parcel');
  assert.equal(resolved.viewMode, '3d');
  assert.equal(resolved.drawerTab, 'massing3d');
});

test('parseMap3DQueryIntent: parses ?view=3d, ?erf=, ?viewpoint=, and ?tab= query parameters', () => {
  assert.deepEqual(
    parseMap3DQueryIntent('?view=3d&erf=12345&viewpoint=table-mountain&tab=massing3d'),
    {
      is3D: true,
      erf: '12345',
      viewpoint: 'table-mountain',
      tab: 'massing3d',
    }
  );
  assert.deepEqual(parseMap3DQueryIntent(''), { is3D: false });
  assert.deepEqual(parseMap3DQueryIntent('?view=2d&erf=99'), { is3D: false, erf: '99' });
});

test('buildErfLookupHandoff + resolveMapHandoff: preserves optional agentQuery for AI due-diligence handoffs', () => {
  const navState = buildErfLookupHandoff({
    erfNumber: '4821',
    allotmentArea: 'Sea Point',
    agentQuery: '  Analyze rezoning impact for ERF 4821 in Sea Point  ',
  });
  const resolved = resolveMapHandoff(navState);

  assert.equal(resolved.intent?.mode, 'lookup_erf');
  assert.equal(resolved.agentQuery, 'Analyze rezoning impact for ERF 4821 in Sea Point');

  const blankQueryState = buildErfLookupHandoff({
    erfNumber: '4821',
    agentQuery: '   ',
  });
  const resolvedBlank = resolveMapHandoff(blankQueryState);
  assert.equal(resolvedBlank.agentQuery, undefined);
});
