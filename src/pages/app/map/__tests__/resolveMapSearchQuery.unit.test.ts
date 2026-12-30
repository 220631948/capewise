/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/resolveMapSearchQuery.unit.test.ts
 * PURPOSE:
 *   Unit tests for the `/app/map?q=...` multi-tier search resolver and the
 *   `useMapFilters` URL search-parameter contract (`?q=` vs `?location=`).
 *
 * RESPONSIBILITIES:
 *   - Verify Tier 1a municipal area resolution (e.g. "Claremont") without
 *     activating geocoding
 *   - Verify Tier 1b `/api/suburbs` + choropleth polygon resolution
 *   - Verify Tier 2 local offline cadastre resolution
 *   - Verify Tier 3 authenticated geocoding, EPSG:4326 `[lng, lat]` ordering,
 *     and Null Island `[0, 0]` rejection
 *   - Verify guest street queries return `auth_required` with the canonical
 *     sign-in notice and never call `geocodeAddress`
 *   - Verify `isAuthLoading: true` defers Tier 3 without flashing guest notice
 *   - Verify no-match returns a plain-language recovery message
 *   - Verify `AbortController` cancels in-flight lookups cleanly
 *   - Verify `useMapFilters` keeps `?q=` out of `mapFilters.locations` while
 *     preserving `?location=`, `?erf=`, and `?view=` deep links
 *
 * HARNESS: node:test + node:assert/strict (run via `npx tsx --test`).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUEST_ADDRESS_SEARCH_AUTH_NOTICE,
  resolveMapSearchQuery,
} from '../resolveMapSearchQuery';
import {
  applyFiltersToSearchParams,
  clearFilterSearchParams,
  parseFiltersFromSearchParams,
} from '@/hooks/useMapFilters';
import { countActiveMapFilters } from '@/store/mapFilterStore';
import type { OfflineParcelMetadata } from '@/services/offlineCadastreService';

describe('resolveMapSearchQuery', () => {
  it('resolves a fast-submitted suburb like "Claremont" via Tier 1a municipal areas without calling geocode', async () => {
    let suburbFetchCalled = false;
    let offlineCalled = false;
    let geocodeCalled = false;

    const result = await resolveMapSearchQuery(
      'Claremont',
      { isAuthenticated: false },
      {
        fetchSuburbs: async () => {
          suburbFetchCalled = true;
          return [];
        },
        searchOfflineCadastre: async () => {
          offlineCalled = true;
          return [];
        },
        geocodeAddress: async () => {
          geocodeCalled = true;
          return [];
        },
      },
    );

    assert.strictEqual(result.status, 'resolved');
    assert.strictEqual(result.tier, 'municipal_area');
    assert.match(result.label, /Claremont/i);
    // EPSG:4326 [lng, lat] around Cape Town (~18.46, -33.98)
    assert.ok(result.center[0] > 18 && result.center[0] < 19, 'longitude must be first');
    assert.ok(result.center[1] < -33 && result.center[1] > -35, 'latitude must be second');
    assert.ok(Array.isArray(result.bbox) && result.bbox.length === 4);
    assert.strictEqual(suburbFetchCalled, false);
    assert.strictEqual(offlineCalled, false);
    assert.strictEqual(geocodeCalled, false);
  });

  it('resolves a public suburb via Tier 1b /api/suburbs and choropleth polygon bounds', async () => {
    const result = await resolveMapSearchQuery(
      'Gardens',
      { isAuthenticated: false },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async (q) => [
          {
            suburb: q.toUpperCase(),
            medianValueZar: 4500000,
            zarPerSqm: 22000,
            propertyCount: 950,
            valueChangePct: 5.2,
            provenanceBadge: 'CoCT',
          },
        ],
        fetchSuburbChoropleth: async () => [
          {
            properties: { suburb: 'GARDENS' },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.405, -33.94],
                  [18.42, -33.94],
                  [18.42, -33.93],
                  [18.405, -33.93],
                  [18.405, -33.94],
                ],
              ],
            },
          },
        ],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async () => {
          throw new Error('geocodeAddress should not be called for suburb match');
        },
      },
    );

    assert.strictEqual(result.status, 'resolved');
    assert.strictEqual(result.tier, 'suburb');
    assert.strictEqual(result.label, 'GARDENS');
    assert.deepStrictEqual(result.center, [18.4125, -33.935]);
    assert.deepStrictEqual(result.bbox, [18.405, -33.94, 18.42, -33.93]);
  });

  it('resolves local offline cadastre hits in Tier 2 before geocoding', async () => {
    let geocodeCalled = false;
    const offlineRecord: OfflineParcelMetadata = {
      id: 'offline-123',
      erfNumber: '1234',
      suburb: 'GARDENS',
      allotmentArea: 'CAPE TOWN',
      municipality: 'City of Cape Town',
      address: '12 Kloof Street, Gardens',
      zoningCode: 'MU2',
      center: { lng: 18.4119, lat: -33.9308 },
      hasGeometry: false,
      shardKey: 'gardens',
      normalizedTokens: ['12', 'kloof', 'street', 'gardens'],
      provenance: 'offline_cadastre',
      isOffline: true,
    };

    const result = await resolveMapSearchQuery(
      '12 Kloof Street, Gardens',
      { isAuthenticated: false },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [offlineRecord],
        geocodeAddress: async () => {
          geocodeCalled = true;
          return [];
        },
      },
    );

    assert.strictEqual(result.status, 'resolved');
    assert.strictEqual(result.tier, 'offline_cadastre');
    assert.strictEqual(result.label, '12 Kloof Street, Gardens');
    assert.deepStrictEqual(result.center, [18.4119, -33.9308]);
    assert.strictEqual(geocodeCalled, false);
  });

  it('geocodes street addresses for signed-in users and rejects Null Island [0, 0]', async () => {
    const result = await resolveMapSearchQuery(
      '12 Kloof Street, Gardens',
      { isAuthenticated: true },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async () => [
          // Null Island candidate must be rejected
          {
            address: 'Invalid Null Island',
            lat: 0,
            lng: 0,
            source: 'nominatim',
          },
          {
            address: '12 Kloof Street, Gardens, Cape Town',
            formattedAddress: '12 Kloof Street, Gardens, Cape Town',
            lat: -33.9308,
            lng: 18.4119,
            source: 'opencage',
          },
        ],
      },
    );

    assert.strictEqual(result.status, 'resolved');
    assert.strictEqual(result.tier, 'geocode');
    assert.strictEqual(result.label, '12 Kloof Street, Gardens, Cape Town');
    assert.deepStrictEqual(result.center, [18.4119, -33.9308]);
  });

  it('returns auth_required with canonical sign-in notice for guest street queries without calling geocodeAddress', async () => {
    let geocodeCalled = false;

    const result = await resolveMapSearchQuery(
      '12 Kloof Street, Gardens',
      { isAuthenticated: false, isAuthLoading: false },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async () => {
          geocodeCalled = true;
          return [];
        },
      },
    );

    assert.strictEqual(result.status, 'auth_required');
    assert.strictEqual(result.query, '12 Kloof Street, Gardens');
    assert.strictEqual(result.notice, GUEST_ADDRESS_SEARCH_AUTH_NOTICE);
    assert.strictEqual(geocodeCalled, false);
  });

  it('defers Tier 3 decision while auth state is still loading', async () => {
    const result = await resolveMapSearchQuery(
      '12 Kloof Street, Gardens',
      { isAuthenticated: false, isAuthLoading: true },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async () => [],
      },
    );

    assert.strictEqual(result.status, 'deferred_auth');
  });

  it('returns a plain-language recovery message when no tier matches (including Null Island only)', async () => {
    const result = await resolveMapSearchQuery(
      '999 Nonexistent Lane, Nowhere',
      { isAuthenticated: true },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async () => [
          { address: 'Null Island', lat: 0, lng: 0, source: 'nominatim' },
        ],
      },
    );

    assert.strictEqual(result.status, 'not_found');
    assert.strictEqual(result.query, '999 Nonexistent Lane, Nowhere');
    assert.match(result.message, /999 Nonexistent Lane, Nowhere/);
  });

  it('cancels in-flight lookups via AbortController so stale responses never resolve', async () => {
    const controller = new AbortController();

    const promise = resolveMapSearchQuery(
      '12 Kloof Street, Gardens',
      { isAuthenticated: true, signal: controller.signal },
      {
        searchMunicipalAreas: () => [],
        fetchSuburbs: async () => [],
        searchOfflineCadastre: async () => [],
        geocodeAddress: async (_addr, opts) =>
          new Promise((resolve, reject) => {
            opts?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
            setTimeout(() => {
              resolve([
                {
                  address: 'Stale Result',
                  lat: -33.9308,
                  lng: 18.4119,
                  source: 'opencage',
                },
              ]);
            }, 50);
          }),
      },
    );

    controller.abort();
    const result = await promise;
    assert.strictEqual(result.status, 'aborted');
  });
});

describe('useMapFilters ?q= vs ?location= URL contract', () => {
  it('never loads ?q= into mapFilters.locations', () => {
    const params = new URLSearchParams('q=12%20Kloof%20Street%2C%20Gardens');
    const parsed = parseFiltersFromSearchParams(params);
    assert.deepStrictEqual(parsed.locations, []);
    assert.strictEqual(countActiveMapFilters(parsed), 0);
  });

  it('keeps ?location= strictly for municipality filters unchanged', () => {
    const params = new URLSearchParams('location=City%20of%20Cape%20Town');
    const parsed = parseFiltersFromSearchParams(params);
    assert.deepStrictEqual(parsed.locations, ['City of Cape Town']);
    assert.strictEqual(countActiveMapFilters(parsed), 1);
  });

  it('preserves ?q=, ?erf=, and ?view= when applying or clearing map filters', () => {
    const initial = new URLSearchParams(
      'q=12%20Kloof%20Street&erf=104958&view=3d&location=City%20of%20Cape%20Town',
    );
    const updated = applyFiltersToSearchParams(initial, {
      locations: ['Stellenbosch'],
    });
    assert.strictEqual(updated.get('q'), '12 Kloof Street');
    assert.strictEqual(updated.get('erf'), '104958');
    assert.strictEqual(updated.get('view'), '3d');
    assert.deepStrictEqual(updated.getAll('location'), ['Stellenbosch']);

    const cleared = clearFilterSearchParams(updated);
    assert.strictEqual(cleared.get('q'), '12 Kloof Street');
    assert.strictEqual(cleared.get('erf'), '104958');
    assert.strictEqual(cleared.get('view'), '3d');
    assert.deepStrictEqual(cleared.getAll('location'), []);
  });
});
