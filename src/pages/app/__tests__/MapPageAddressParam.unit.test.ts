/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageAddressParam.unit.test.ts
 * PURPOSE:
 *   Unit tests for /app/map?address=<query> deep-link resolution via
 *   resolveMapAddressDeepLink and MapPage integration contracts.
 *
 * RESPONSIBILITIES:
 *   - Verify resolved street address selects live ParcelRecord and flies to [lng, lat]
 *   - Verify router navigation state addressMatch skips duplicate address lookup fetch
 *   - Verify short (<3 char) address queries show toast without fetching
 *   - Verify empty lookup results show "Address not found" toast
 *   - Verify HTTP 503 (COCT_CADASTRE_UNAVAILABLE) shows error feedback toast
 *   - Verify null getLiveErfRecord still flies to valid coordinates with informative toast
 *   - Verify [0, 0] coordinates are rejected without calling getLiveErfRecord
 *
 * HARNESS: node:test (npx tsx --test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ParcelRecord } from '@/types/domain';
import {
  resolveMapAddressDeepLink,
  type MapAddressMatch,
  type MapAddressToastPayload,
} from '@/pages/app/map/addressDeepLink';

const SAMPLE_MATCH: MapAddressMatch = {
  sg26Code: 'C016000700010495800000',
  erfNumber: '104958',
  suburb: 'GARDENS',
  address: '12 KLOOF STREET, GARDENS',
  zoning: 'GR4',
  extentM2: 485,
  coordinates: [18.4123, -33.9301],
  source: 'coct-property-featureserver',
};

const SAMPLE_PARCEL = {
  id: 'wcgp-99104958',
  erfNumber: '104958',
  suburb: 'GARDENS',
  address: '12 KLOOF STREET, GARDENS',
  center: { lng: 18.4123, lat: -33.9301 },
} as unknown as ParcelRecord;

describe('resolveMapAddressDeepLink', () => {
  it('fetches /api/commercial/lookup/address, loads live parcel, and resolves coordinates', async () => {
    const fetchedUrls: string[] = [];
    const resolvedCalls: Array<{ record: ParcelRecord; coords: [number, number] }> = [];
    const coordOnlyCalls: Array<[number, number]> = [];
    const toasts: MapAddressToastPayload[] = [];
    const liveErfCalls: Array<[number, number]> = [];

    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '12 Kloof Street, Gardens',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrls.push(String(input));
        return new Response(JSON.stringify({ results: [SAMPLE_MATCH] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
      getLiveErfRecordImpl: async (lng, lat) => {
        liveErfCalls.push([lng, lat]);
        return SAMPLE_PARCEL;
      },
      onParcelResolved: (record, coords) => resolvedCalls.push({ record, coords }),
      onCoordinatesOnly: (coords) => coordOnlyCalls.push(coords),
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(fetchedUrls.length, 1);
    assert.strictEqual(
      fetchedUrls[0],
      '/api/commercial/lookup/address?q=12%20Kloof%20Street%2C%20Gardens',
    );
    assert.deepStrictEqual(liveErfCalls, [[18.4123, -33.9301]]);
    assert.strictEqual(resolvedCalls.length, 1);
    assert.strictEqual(resolvedCalls[0].record.id, 'wcgp-99104958');
    assert.deepStrictEqual(resolvedCalls[0].coords, [18.4123, -33.9301]);
    assert.strictEqual(coordOnlyCalls.length, 0);
    assert.strictEqual(toasts.length, 0);
  });

  it('reuses matching router navigation state without calling /api/commercial/lookup/address', async () => {
    let fetchCount = 0;
    const resolvedCalls: Array<{ record: ParcelRecord; coords: [number, number] }> = [];
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '12 Kloof Street, Gardens',
      routerStateMatch: SAMPLE_MATCH,
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () => {
        fetchCount += 1;
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }) as typeof fetch,
      getLiveErfRecordImpl: async () => SAMPLE_PARCEL,
      onParcelResolved: (record, coords) => resolvedCalls.push({ record, coords }),
      onCoordinatesOnly: () => {},
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(fetchCount, 0, 'must skip duplicate address lookup when router state matches');
    assert.strictEqual(resolvedCalls.length, 1);
    assert.deepStrictEqual(resolvedCalls[0].coords, [18.4123, -33.9301]);
    assert.strictEqual(toasts.length, 0);
  });

  it('shows toast without fetching when address query is shorter than 3 characters', async () => {
    let fetchCount = 0;
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: 'ab',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () => {
        fetchCount += 1;
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }) as typeof fetch,
      getLiveErfRecordImpl: async () => null,
      onParcelResolved: () => {},
      onCoordinatesOnly: () => {},
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(fetchCount, 0);
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].title, 'Address too short');
    assert.strictEqual(toasts[0].variant, 'destructive');
  });

  it('shows destructive toast when no address matches', async () => {
    let liveErfCount = 0;
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '999 Nonexistent Lane',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
      getLiveErfRecordImpl: async () => {
        liveErfCount += 1;
        return null;
      },
      onParcelResolved: () => {},
      onCoordinatesOnly: () => {},
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(liveErfCount, 0);
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].title, 'Address not found');
    assert.strictEqual(toasts[0].variant, 'destructive');
  });

  it('shows cadastre unavailable toast on HTTP 503 COCT_CADASTRE_UNAVAILABLE', async () => {
    let liveErfCount = 0;
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '12 Kloof Street',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            error: 'City of Cape Town cadastre service is temporarily unavailable.',
            code: 'COCT_CADASTRE_UNAVAILABLE',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
      getLiveErfRecordImpl: async () => {
        liveErfCount += 1;
        return null;
      },
      onParcelResolved: () => {},
      onCoordinatesOnly: () => {},
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(liveErfCount, 0);
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].title, 'Address lookup unavailable');
    assert.strictEqual(toasts[0].variant, 'destructive');
  });

  it('flies to valid coordinates and shows informative toast when getLiveErfRecord returns null', async () => {
    const coordOnlyCalls: Array<[number, number]> = [];
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '12 Kloof Street, Gardens',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ results: [SAMPLE_MATCH] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
      getLiveErfRecordImpl: async () => null,
      onParcelResolved: () => {
        assert.fail('onParcelResolved should not be called when getLiveErfRecord returns null');
      },
      onCoordinatesOnly: (coords) => coordOnlyCalls.push(coords),
      onToast: (t) => toasts.push(t),
    });

    assert.deepStrictEqual(coordOnlyCalls, [[18.4123, -33.9301]]);
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].title, 'Address located');
  });

  it('rejects [0, 0] coordinates without calling getLiveErfRecord', async () => {
    let liveErfCount = 0;
    const toasts: MapAddressToastPayload[] = [];
    const controller = new AbortController();

    await resolveMapAddressDeepLink({
      addressParam: '12 Kloof Street',
      signal: controller.signal,
      resolveApiUrlImpl: (p) => p,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            results: [{ ...SAMPLE_MATCH, coordinates: [0, 0] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
      getLiveErfRecordImpl: async () => {
        liveErfCount += 1;
        return null;
      },
      onParcelResolved: () => {},
      onCoordinatesOnly: () => {},
      onToast: (t) => toasts.push(t),
    });

    assert.strictEqual(liveErfCount, 0);
    assert.strictEqual(toasts.length, 1);
    assert.strictEqual(toasts[0].title, 'Address not found');
    assert.strictEqual(toasts[0].variant, 'destructive');
  });

  it('wires ?address= resolution into MapPage.tsx while preserving ?location= stale-parcel guard', () => {
    const mapPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(mapPageSrc.includes("searchParams.get('address')"));
    assert.ok(mapPageSrc.includes('resolveMapAddressDeepLink'));
    assert.ok(mapPageSrc.includes('if (locationParam && erfParam && currentSelectedErf && drawerOpenSyncRef.current)'));
  });
});
