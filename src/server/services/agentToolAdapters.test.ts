/**
 * ============================================================
 * FILE: src/server/services/agentToolAdapters.test.ts
 * PURPOSE:
 *   Unit tests for createServerParcelLookup and createServerNeighborhoodLookup
 *   verifying live CoCT Property FeatureServer queries, clean misses, erfNo
 *   sanitization, in-process Places lookup delegation, and strict fail-closed
 *   behavior with zero fixture fallback.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createServerNeighborhoodLookup,
  createServerParcelLookup,
} from './agentToolAdapters.ts';
import { createDefaultRegistry, findTool } from '../../agent-core/index.ts';
import type { AgentEngineDeps, AgentToolContext } from '../../agent-core/types.ts';
import { envAirQualityTool } from '../../agent-core/tools/envAirQuality.ts';
import { geminiAreaSummaryTool } from '../../agent-core/tools/geminiAreaSummary.ts';

const baseCtx: AgentToolContext = {
  userId: 'uid-test-1',
  tenantId: 'tenant-test-1',
  sessionId: 'sess-1',
  traceId: 'trace-adapters-1',
  budgetRemainingCent: 200,
};

describe('createServerParcelLookup', () => {
  it('resolves a CoCT parcel by erfNo and emits Tier-1 evidence through parcel_lookup', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 42,
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.421, -33.92],
                    [18.421, -33.921],
                    [18.42, -33.921],
                    [18.42, -33.92],
                  ],
                ],
              },
              properties: { PRTY_NMBR: '20488-RE', ZONING: 'GB7', OFC_SBRB_NAME: 'CAPE TOWN' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const parcelLookup = createServerParcelLookup({ fetchImpl: mockFetch });
    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'id-1',
      parcelLookup,
    };
    const registry = createDefaultRegistry(deps);
    const tool = findTool(registry, 'parcel_lookup');
    const result = await tool.handler({ erfNo: 'ERF 20488-RE' }, baseCtx);

    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].includes('services6.arcgis.com'));
    assert.ok(requestedUrls[0].includes("PRTY_NMBR%3D%2720488-RE%27"));
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].toolName, 'parcel_lookup');
    const jsonItem = result.content.find((c) => c.type === 'json');
    assert.ok(jsonItem && jsonItem.type === 'json');
    assert.equal((jsonItem.data as { properties?: { PRTY_NMBR?: string } }).properties?.PRTY_NMBR, '20488-RE');
  });

  it('returns a clean miss with empty evidence when CoCT FeatureServer returns 0 features', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;

    const parcelLookup = createServerParcelLookup({ fetchImpl: mockFetch });
    const registry = createDefaultRegistry({
      fetch: mockFetch,
      now: () => new Date('2026-12-29T00:00:00.000Z'),
      newId: () => 'id-2',
      parcelLookup,
    });
    const tool = findTool(registry, 'parcel_lookup');
    const result = await tool.handler({ lngLat: [18.4241, -33.9249] }, baseCtx);

    assert.deepEqual(result.evidence, []);
    const textItem = result.content.find((c) => c.type === 'text');
    assert.ok(textItem && textItem.type === 'text');
    assert.match(textItem.text, /No parcel found/i);
  });

  it('rejects SQL-injection characters in erfNo without querying unsafe where clause', async () => {
    let fetchCalled = false;
    const mockFetch = (async () => {
      fetchCalled = true;
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const parcelLookup = createServerParcelLookup({ fetchImpl: mockFetch });
    const hit = await parcelLookup({ erfNo: "123' OR 1=1--" }, baseCtx);
    assert.equal(hit, null);
    assert.equal(fetchCalled, false);
  });
});

describe('createServerNeighborhoodLookup', () => {
  it('calls in-process lookupPlaces with allowFixture: false and returns live provider results', async () => {
    let capturedAllowFixture: boolean | undefined;
    let capturedLat: number | undefined;
    let capturedLng: number | undefined;

    const neighborhoodLookup = createServerNeighborhoodLookup({
      getDb: () => null,
      lookupPlaces: async (opts) => {
        capturedAllowFixture = opts.allowFixture;
        capturedLat = opts.lat;
        capturedLng = opts.lng;
        return {
          status: 'available',
          provider: 'google-places',
          cached: false,
          nearbyPoiCount: 1,
          places: [
            {
              id: 'places/live-1',
              name: 'Green Point Park',
              category: 'parks',
              primaryType: 'park',
              types: ['park'],
              formattedAddress: '1 Fritz Sonnenberg Rd, Green Point',
              location: [18.409, -33.904],
              straightLineDistanceMeters: 300,
              routeDistanceMeters: null,
              routeDurationMinutes: null,
              routeUnavailableReason: 'routes_api_unconfigured',
              source: 'google-places',
              tier: 'provider',
              fetchedAt: '2026-12-29T00:00:00.000Z',
            },
          ],
        };
      },
    });

    const result = await neighborhoodLookup(
      { center: [18.41, -33.905], radiusMeters: 1500, parcelId: 'ERF-GP-1' },
      baseCtx
    );

    assert.equal(capturedAllowFixture, false);
    assert.equal(capturedLng, 18.41);
    assert.equal(capturedLat, -33.905);
    assert.equal(result.status, 'available');
    assert.equal(result.provider, 'google-places');
    assert.equal(result.places.length, 1);
  });

  it('converts fixture or unavailable upstream responses into fail-closed unavailable', async () => {
    const fixtureLookup = createServerNeighborhoodLookup({
      getDb: () => null,
      lookupPlaces: async () => ({
        status: 'available',
        provider: 'fixture',
        cached: false,
        nearbyPoiCount: 1,
        places: [],
      }),
    });

    const res = await fixtureLookup(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      baseCtx
    );
    assert.equal(res.status, 'unavailable');
    assert.equal(res.provider, 'none');
    assert.deepEqual(res.places, []);
  });
});

describe('Direct invocation of pruned stub modules emits zero evidence', () => {
  it('envAirQualityTool and geminiAreaSummaryTool return status: not-executed with empty evidence', async () => {
    const aq = await envAirQualityTool.handler({ center: [18.4241, -33.9249] }, baseCtx);
    assert.deepEqual(aq.evidence, []);
    const aqJson = aq.content.find((c) => c.type === 'json');
    assert.ok(aqJson && aqJson.type === 'json');
    assert.equal((aqJson.data as { status?: string }).status, 'not-executed');

    const ai = await geminiAreaSummaryTool.handler(
      { center: [18.4241, -33.9249], erfNumber: '1001' },
      baseCtx
    );
    assert.deepEqual(ai.evidence, []);
    const aiJson = ai.content.find((c) => c.type === 'json');
    assert.ok(aiJson && aiJson.type === 'json');
    assert.equal((aiJson.data as { status?: string }).status, 'not-executed');
  });
});
