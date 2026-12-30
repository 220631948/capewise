import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultRegistry, type AgentEngineDeps } from '../../agent-core/index.ts';
import { createServerAgentDeps, lookupParcelLive } from './serverAgentDeps.ts';
import { lookupSolarInsights } from './solarLookupService.ts';
import { createAgentStreamHandlers } from '../routes/agentStreamRoutes.ts';

describe('Server services & shared createServerAgentDeps wiring', () => {
  it('lookupParcelLive queries CoCT ArcGIS Property FeatureServer by erfNo and lngLat', async () => {
    const urls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { PRTY_NMBR: '1042', OFC_SBRB_NAME: 'RETREAT', ZONING: 'SR1' },
              geometry: { type: 'Point', coordinates: [18.46, -34.06] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const byErf = await lookupParcelLive({ erfNo: '1042' }, { fetchImpl: mockFetch });
    assert.ok(byErf);
    assert.equal((byErf.properties as Record<string, unknown>).PRTY_NMBR, '1042');
    assert.ok(urls[0].includes('Property/FeatureServer/0/query'));
    assert.ok(urls[0].includes('PRTY_NMBR'));

    const byCoords = await lookupParcelLive({ lngLat: [18.46, -34.06] }, { fetchImpl: mockFetch });
    assert.ok(byCoords);
    assert.ok(urls[1].includes('esriGeometryPoint'));
  });

  it('lookupSolarInsights enforces 30-day cache expiry and deletes stale entries', async () => {
    let deleted = false;
    let written = false;
    const staleTimestamp = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const fakeDb = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({ timestamp: staleTimestamp, payload: { stale: true } }),
            ref: {
              delete: async () => {
                deleted = true;
              },
            },
          }),
          set: async () => {
            written = true;
          },
        }),
      }),
    } as unknown as Parameters<typeof lookupSolarInsights>[0]['db'];

    const res = await lookupSolarInsights({
      lat: -33.9249,
      lng: 18.4241,
      db: fakeDb,
      env: { GOOGLE_MAPS_PLATFORM_KEY: 'test-key-123' },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            imageryQuality: 'HIGH',
            solarPotential: { maxArrayPanelsCount: 16, maxSunshineHoursPerYear: 1800 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch,
    });

    assert.equal(deleted, true, 'stale >30d solar cache doc must be deleted');
    assert.equal(written, true, 'fresh solar payload must be cached');
    assert.equal(res.status, 'available');
    if (res.status === 'available') {
      assert.equal(res.cached, false);
      assert.equal(res.summary.maxArrayPanelsCount, 16);
    }
  });

  it('createServerAgentDeps wires all 5 live adapters and registers all 23 tools', () => {
    const serverDeps = createServerAgentDeps({
      getDb: () => null,
      fetchImpl: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
      resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
    });

    assert.equal(typeof serverDeps.parcelLookup, 'function');
    assert.equal(typeof serverDeps.neighborhoodLookup, 'function');
    assert.equal(typeof serverDeps.solarLookup, 'function');
    assert.equal(typeof serverDeps.airQualityLookup, 'function');
    assert.equal(typeof serverDeps.areaSummary, 'function');
    assert.equal(typeof serverDeps.bylawRagSearch, 'function');

    const registry = createDefaultRegistry(serverDeps);
    assert.equal(registry.length, 23);
  });

  it('createAgentStreamHandlers forwards createEngineDeps live adapters into createEngine', async () => {
    let capturedDeps: AgentEngineDeps | undefined;
    const handlers = createAgentStreamHandlers({
      createEngine: ((deps: AgentEngineDeps) => {
        capturedDeps = deps;
        return {
          run: async () => ({
            traceId: 't1',
            plan: { intent: 'unknown', query: 'test', steps: [] },
            stepResults: [],
            answer: 'ok',
            evidence: [],
            totalCostCent: 0,
            converged: true,
            badges: [],
          }),
        } as unknown as ReturnType<
          NonNullable<Parameters<typeof createAgentStreamHandlers>[0]>['createEngine']
        >;
      }) as unknown as Parameters<typeof createAgentStreamHandlers>[0]['createEngine'],
      createEngineDeps: ({ fetch: streamFetch, now, newId, resolveHost }) =>
        createServerAgentDeps({
          getDb: () => null,
          fetchImpl: streamFetch,
          now,
          newId,
          resolveHost,
        }),
    });

    const req = {
      body: { query: 'test solar and air quality', center: { lng: 18.4241, lat: -33.9249 } },
      headers: {},
      auth: { decodedToken: { uid: 'u1', tenantId: 't1' } },
    } as unknown as Parameters<typeof handlers.streamHandler>[0];

    const res = {
      statusCode: 200,
      writeHead: () => res,
      setHeader: () => {},
      flushHeaders: () => {},
      write: () => true,
      end: () => {},
      on: () => {},
      status: () => res,
      json: () => res,
    } as unknown as Parameters<typeof handlers.streamHandler>[1];

    handlers.streamHandler(req, res);
    await new Promise((r) => setTimeout(r, 20));

    assert.ok(capturedDeps, 'createEngine must be invoked');
    assert.equal(typeof capturedDeps.parcelLookup, 'function');
    assert.equal(typeof capturedDeps.neighborhoodLookup, 'function');
    assert.equal(typeof capturedDeps.solarLookup, 'function');
    assert.equal(typeof capturedDeps.airQualityLookup, 'function');
    assert.equal(typeof capturedDeps.areaSummary, 'function');
  });
});
