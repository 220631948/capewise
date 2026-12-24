/**
 * ============================================================
 * FILE: src/lib/__tests__/mapNavigationState.unit.test.ts
 * PURPOSE:
 *   Behavioral unit tests for the typed `/app/map` navigation handoff
 *   contract (`src/lib/mapNavigationState.ts`). Verifies all three
 *   `MapHandoffIntent` modes (`camera`, `lookup_erf`, `focus_parcel`),
 *   legacy state normalization, EPSG:4326 coordinate guards, cold-mount
 *   override detection (`hasMapHandoffIntent`), and strict demo-fixture
 *   hydration rules (`hydrateVerifiedDemoFixture`).
 *
 * RESPONSIBILITIES:
 *   - Verify typed builders produce valid `MapNavigationState` payloads
 *   - Verify `resolveMapHandoff` resolves typed and legacy router states
 *   - Verify non-enriched bookmarks and bare-string deal fallbacks never
 *     substitute synthetic demo fixture `wcgp-1029`
 *   - Verify short numeric ERF IDs ("9", "29", "1029") never suffix-match
 *     `CADASTRE_PARCELS_STORE`
 *   - Verify `hasMapHandoffIntent` protects `camera` and `lookup_erf`
 *     handoffs from cold-start profile default bounds
 *
 * ARCHITECTURE ROLE:
 *   Pure Node unit test suite (no DOM or Firestore mocks required).
 *
 * KEY ELEMENTS:
 *   - Tests for buildCameraHandoff, buildErfLookupHandoff, buildParcelFocusHandoff
 *   - Tests for resolveMapHandoff, hasMapHandoffIntent, hydrateVerifiedDemoFixture
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/mapNavigationState
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE)
 *   - @/types/domain (type ParcelRecord)
 *
 * DATA FLOW:
 *   Input: Builder arguments and raw/legacy location.state objects
 *   Output: Strict assertions on resolved intents and hydrated parcels
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside typed MapHandoffIntent contract.
 *
 * AI AGENT NOTES:
 *   - Keep tests purely behavioral; never assert on source-file strings.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraHandoff,
  buildErfLookupHandoff,
  buildParcelFocusHandoff,
  hasMapHandoffIntent,
  hydrateVerifiedDemoFixture,
  resolveMapHandoff,
} from '@/lib/mapNavigationState';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';
import type { ParcelRecord } from '@/types/domain';

describe('mapNavigationState builders & resolveMapHandoff', () => {
  it('builds and resolves a camera handoff from bookmark mapState ({ lng, lat, zoom }) without selecting any parcel', () => {
    const bookmarkMapState = { lng: 18.4241, lat: -33.9249, zoom: 15.5 };
    const state = buildCameraHandoff({
      center: bookmarkMapState,
      zoom: bookmarkMapState.zoom,
    });

    const resolved = resolveMapHandoff(state);
    assert.deepEqual(resolved.intent, {
      mode: 'camera',
      center: [18.4241, -33.9249],
      zoom: 15.5,
    });
    assert.equal(hasMapHandoffIntent(state), true);
  });

  it('rejects Null Island [0, 0] and out-of-range coordinates in camera handoffs', () => {
    const nullIsland = buildCameraHandoff({ center: [0, 0], zoom: 16 });
    assert.equal(resolveMapHandoff(nullIsland).intent, null);
    assert.equal(hasMapHandoffIntent(nullIsland), false);

    const outOfRange = buildCameraHandoff({ center: [220, -95], zoom: 16 });
    assert.equal(resolveMapHandoff(outOfRange).intent, null);
  });

  it('builds and resolves a lookup_erf handoff for watchlist alerts with erfNumber and allotmentArea', () => {
    const state = buildErfLookupHandoff({
      erfNumber: 'ERF 4821',
      allotmentArea: 'CLAREMONT',
    });

    const resolved = resolveMapHandoff(state);
    assert.deepEqual(resolved.intent, {
      mode: 'lookup_erf',
      erfNumber: '4821',
      allotmentArea: 'CLAREMONT',
    });
    assert.equal(hasMapHandoffIntent(state), true);
  });

  it('builds and resolves a lookup_erf handoff for deals with optional fallbackCenter and never Cafda Village defaults', () => {
    const state = buildErfLookupHandoff({
      erfNumber: 'erf-7712',
      parcelId: 'cct-7712',
      address: '12 Main Road, Sea Point',
      fallbackCenter: [18.3885, -33.9162],
    });

    const resolved = resolveMapHandoff(state);
    assert.deepEqual(resolved.intent, {
      mode: 'lookup_erf',
      erfNumber: '7712',
      parcelId: 'cct-7712',
      address: '12 Main Road, Sea Point',
      fallbackCenter: [18.3885, -33.9162],
    });
  });

  it('builds and resolves a focus_parcel handoff while preserving showBuffer, activateLayers, and target framing', () => {
    const parcel: ParcelRecord = {
      id: 'cct-29',
      erfNumber: '29',
      allotmentArea: 'WOODSTOCK',
      suburb: 'Woodstock',
      zoning: 'MU2',
      center: { lng: 18.445, lat: -33.927 },
    };

    const state = buildParcelFocusHandoff({
      parcel,
      showBuffer: true,
      activateLayers: ['zonation_overlay'],
      targetCoordinates: [18.445, -33.927],
      targetZoom: 17,
    });

    const resolved = resolveMapHandoff(state);
    assert.equal(resolved.showBuffer, true);
    assert.deepEqual(resolved.activateLayers, ['zonation_overlay']);
    assert.equal(resolved.intent?.mode, 'focus_parcel');
    if (resolved.intent?.mode === 'focus_parcel') {
      assert.equal(resolved.intent.parcel.id, 'cct-29');
      assert.equal(resolved.intent.parcel.erfNumber, '29');
      assert.equal(resolved.intent.parcel.suburb, 'Woodstock');
      assert.equal(resolved.intent.allowDemoFixtureHydration, undefined);
      assert.deepEqual(resolved.intent.targetCoordinates, [18.445, -33.927]);
      assert.equal(resolved.intent.targetZoom, 17);
    }
  });

  it('safely normalizes legacy non-enriched bookmark { focusErf: { center } } to camera mode', () => {
    const legacyBookmarkState = {
      focusErf: {
        center: { lng: 18.46, lat: -33.98, zoom: 15 },
      },
    };

    const resolved = resolveMapHandoff(legacyBookmarkState);
    assert.deepEqual(resolved.intent, {
      mode: 'camera',
      center: [18.46, -33.98],
      zoom: 15,
    });
  });

  it('safely normalizes legacy bare-string focusErf (DealDossierDrawer fallback) to lookup_erf', () => {
    const legacyDealState = {
      focusErf: 'cct-9876',
      coordinates: [18.412, -33.935],
    };

    const resolved = resolveMapHandoff(legacyDealState);
    assert.deepEqual(resolved.intent, {
      mode: 'lookup_erf',
      erfNumber: 'cct-9876',
      parcelId: 'cct-9876',
      fallbackCenter: [18.412, -33.935],
    });
  });

  it('safely normalizes legacy partial watchlist alert { focusErf: { id, erfNumber, allotmentArea } } to lookup_erf', () => {
    const legacyAlertState = {
      focusErf: {
        id: '3301',
        erfNumber: '3301',
        allotmentArea: 'NEWLANDS',
      },
    };

    const resolved = resolveMapHandoff(legacyAlertState);
    assert.deepEqual(resolved.intent, {
      mode: 'lookup_erf',
      erfNumber: '3301',
      allotmentArea: 'NEWLANDS',
      parcelId: '3301',
    });
  });

  it('safely normalizes legacy queryErfNumber and targetCoordinates while preserving savedMapId and focusDrawing', () => {
    const queryResolved = resolveMapHandoff({
      queryErfNumber: '5512',
      activateLayers: ['cadastre'],
    });
    assert.deepEqual(queryResolved.intent, {
      mode: 'lookup_erf',
      erfNumber: '5512',
    });
    assert.deepEqual(queryResolved.activateLayers, ['cadastre']);

    const cameraResolved = resolveMapHandoff({
      targetCoordinates: [18.472, -34.058],
      targetZoom: 14,
      activateLayers: ['planning_hotspots'],
    });
    assert.deepEqual(cameraResolved.intent, {
      mode: 'camera',
      center: [18.472, -34.058],
      zoom: 14,
    });

    const savedMapResolved = resolveMapHandoff({ savedMapId: 'map-42' });
    assert.equal(savedMapResolved.savedMapId, 'map-42');
    assert.equal(hasMapHandoffIntent({ savedMapId: 'map-42' }), true);

    assert.equal(hasMapHandoffIntent({ activateLayers: ['cadastre'] }), false);
    assert.equal(hasMapHandoffIntent(null), false);
  });
});

describe('hydrateVerifiedDemoFixture guardrails', () => {
  it('never matches short numeric ERF IDs ("9", "29", "1029") to synthetic demo fixture wcgp-1029', () => {
    for (const shortId of ['9', '29', '1029']) {
      const realParcel: ParcelRecord = {
        id: shortId,
        erfNumber: shortId,
        allotmentArea: 'OBSERVATORY',
        suburb: 'Observatory',
        zoning: 'GR2',
        center: { lng: 18.471, lat: -33.938 },
      };

      const hydratedDefault = hydrateVerifiedDemoFixture(realParcel, false, CADASTRE_PARCELS_STORE);
      assert.equal(hydratedDefault.id, shortId);
      assert.equal(hydratedDefault.suburb, 'Observatory');
      assert.equal(hydratedDefault.zoning, 'GR2');

      const hydratedEvenWithFlag = hydrateVerifiedDemoFixture(realParcel, true, CADASTRE_PARCELS_STORE);
      assert.equal(hydratedEvenWithFlag.id, shortId);
      assert.equal(hydratedEvenWithFlag.suburb, 'Observatory');
      assert.equal(hydratedEvenWithFlag.zoning, 'GR2');
    }
  });

  it('never hydrates an empty parcel ID to wcgp-1029', () => {
    const emptyIdParcel: ParcelRecord = {
      id: '',
      erfNumber: '',
      allotmentArea: 'RONDEBOSCH',
      center: { lng: 18.475, lat: -33.963 },
    };
    const result = hydrateVerifiedDemoFixture(emptyIdParcel, true, CADASTRE_PARCELS_STORE);
    assert.equal(result.id, '');
    assert.equal(result.allotmentArea, 'RONDEBOSCH');
  });

  it('hydrates an explicit wcgp-1029 fixture ONLY when allowDemoFixtureHydration is true', () => {
    const demoParcel: ParcelRecord = {
      id: 'wcgp-1029',
      erfNumber: '1029',
      allotmentArea: 'Cafda Village, Retreat',
      center: { lng: 18.472, lat: -34.058 },
    };

    const withoutOptIn = hydrateVerifiedDemoFixture(demoParcel, false, CADASTRE_PARCELS_STORE);
    assert.equal(withoutOptIn.geometry, undefined);

    const withOptIn = hydrateVerifiedDemoFixture(demoParcel, true, CADASTRE_PARCELS_STORE);
    assert.equal(withOptIn.id, 'wcgp-1029');
    assert.equal(withOptIn.zoning, 'SR1');
    assert.ok(withOptIn.geometry);
  });
});
