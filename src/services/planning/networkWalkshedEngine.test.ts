/**
 * ============================================================
 * FILE: src/services/planning/networkWalkshedEngine.test.ts
 * PURPOSE:
 *   Node-test suite for the Feature 2 network walkshed engine: validates
 *   input guardrails, Overpass query/parse, network-routed band results,
 *   Tobler/elevation labeling, and the deterministic-fallback honesty
 *   contract (never a silent fake).
 *
 * RESPONSIBILITIES:
 *   - Prove computationMethod labels match the actual computation path
 *   - Prove Null-Island / out-of-range origins throw (AGENTS.md §2)
 *   - Prove fallback results always carry annotations.fallbackReason
 *
 * ARCHITECTURE ROLE:
 *   Run via: npx tsx --test src/services/planning/networkWalkshedEngine.test.ts
 *   Consumes only ./networkWalkshedEngine — no real network I/O (mock fetch).
 *
 * KEY ELEMENTS:
 *   - assertWalkshedOrigin, sanitizeIntervals, toblerSpeedKmH
 *   - buildOverpassQuery, parseOverpassPayload, clearWalkshedCache
 *   - computeNetworkWalkshed (network, Tobler, fallback, empty-graph paths)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./networkWalkshedEngine (SUT)
 *
 * DATA FLOW:
 *   Input:
 *     Synthetic Overpass graph (3-node L-shape) and elevation payloads via
 *     injected mock fetch; no external endpoints are contacted.
 *   Output:
 *     node:test assertions on NetworkWalkshedResult labels + geometry.
 *
 * CHANGE NOTES:
 *   - Always clearWalkshedCache() per case: the engine holds a module-level
 *     TTL cache keyed on origin/params (not on fetch identity).
 *   - Elevation mock must return exactly graph-node-count entries or the
 *     engine correctly downgrades to the flat model.
 *
 * AI AGENT NOTES:
 *   - Never weaken assertions to force a green run.
 *   - A fallback result without annotations.fallbackReason is a FAILURE.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertWalkshedOrigin,
  sanitizeIntervals,
  toblerSpeedKmH,
  buildOverpassQuery,
  parseOverpassPayload,
  computeNetworkWalkshed,
  clearWalkshedCache,
  type WalkshedEngineDeps,
} from './networkWalkshedEngine';

const ORIGIN: [number, number] = [18.4241, -33.9249]; // Cape Town CBD

/** 3-node L-shaped walkable graph (~37m east, ~45m south). */
const GRAPH_PAYLOAD = {
  version: 0.6,
  elements: [
    { type: 'node', id: 1, lat: -33.9249, lon: 18.4241 },
    { type: 'node', id: 2, lat: -33.9249, lon: 18.4245 },
    { type: 'node', id: 3, lat: -33.9253, lon: 18.4245 },
    { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'footway' } },
    { type: 'way', id: 11, nodes: [2, 3], tags: { highway: 'residential' } },
  ],
};

function okJson(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

function mockDeps(
  impl: (url: string, init?: RequestInit) => Promise<Response>
): WalkshedEngineDeps {
  return {
    fetch: ((url: string, init?: RequestInit) => impl(String(url), init)) as unknown as typeof fetch,
    now: () => new Date('2026-10-01T12:00:00.000Z'),
  };
}

test('guardrails: Null-Island and out-of-range origins throw', () => {
  assert.throws(() => assertWalkshedOrigin([0, 0]), /Null-Island/);
  assert.throws(() => assertWalkshedOrigin([200, 10]), /range|EPSG/i);
  assert.deepEqual(assertWalkshedOrigin([18.4, -33.9]), [18.4, -33.9]);
});

test('sanitizeIntervals: defaults, dedupe/sort, 1-30 minute clamp', () => {
  assert.deepEqual(sanitizeIntervals(undefined), [5, 10, 15]);
  assert.deepEqual(sanitizeIntervals([15, 5, 5, 10]), [5, 10, 15]);
  assert.deepEqual(sanitizeIntervals([2, 30]), [2, 30]);
  assert.deepEqual(sanitizeIntervals([45]), [5, 10, 15]); // >30 dropped -> default
});

test('toblerSpeedKmH: uphill slower than flat, clamped to [0.5, 6]', () => {
  const flat = toblerSpeedKmH(0);
  assert.ok(toblerSpeedKmH(0.3) < flat, 'steep ascent must be slower than flat');
  assert.equal(toblerSpeedKmH(5), 0.5); // extreme uphill clamps at floor
  assert.ok(toblerSpeedKmH(-0.05) <= 6);
});

test('buildOverpassQuery: bounded walkable-only filter, JSON output', () => {
  const q = buildOverpassQuery(-33.9249, 18.4241, 800);
  assert.match(q, /\[out:json\]/);
  assert.match(q, /around:800/);
  assert.match(q, /footway\|path/);
  assert.ok(!q.includes('motorway'), 'walkable filter must not include motorways');
});

test('parseOverpassPayload: node/way graph with deterministic node cap', () => {
  const full = parseOverpassPayload(GRAPH_PAYLOAD, 100);
  assert.equal(full.nodes.size, 3);
  assert.equal(full.truncated, false);

  const capped = parseOverpassPayload(GRAPH_PAYLOAD, 2);
  assert.equal(capped.nodes.size, 2, 'node cap must truncate deterministically');
  assert.equal(capped.truncated, true);

  assert.throws(() => parseOverpassPayload({ nope: true }), /malformed/);
});

test('network path (flat): routed bands + honest annotations when elevation fails', async () => {
  clearWalkshedCache();
  const overpassCalls: string[] = [];
  const deps = mockDeps(async (url, init) => {
    if ((init?.method ?? 'GET') === 'POST' || url.includes('overpass')) {
      overpassCalls.push(url);
      return okJson(GRAPH_PAYLOAD);
    }
    throw new Error('elevation offline');
  });

  const result = await computeNetworkWalkshed(
    { origin: ORIGIN, intervalsMinutes: [5, 10, 15], slopeDecayEnabled: true },
    deps
  );

  assert.equal(result.computationMethod, 'topological_network_flat');
  assert.ok(overpassCalls.length > 0, 'must query Overpass');
  const ann = result.annotations ?? {};
  assert.equal(ann.network, 'osm-overpass');
  assert.equal(ann.networkNodes, 3);
  assert.equal(ann.slope, 'not-applied-elevation-unavailable');
  assert.equal(result.isochrones.length, 3);
  for (const band of result.isochrones) {
    assert.ok(band.areaHectares >= 0, `band ${band.intervalMinutes} area`);
    assert.ok(band.polygonGeoJson.coordinates.length > 0, `band ${band.intervalMinutes} geometry`);
  }
  assert.ok(result.isochrones[0].areaHectares > 0, '5-min band must cover the L-graph');
});

test('network path (Tobler): elevation applied labels topological_network_tobler', async () => {
  clearWalkshedCache();
  const deps = mockDeps(async (_url, init) => {
    if ((init?.method ?? 'GET') === 'POST') return okJson(GRAPH_PAYLOAD);
    return okJson({ elevation: [10, 11, 12] });
  });

  const result = await computeNetworkWalkshed(
    { origin: ORIGIN, intervalsMinutes: [5], slopeDecayEnabled: true },
    deps
  );

  assert.equal(result.computationMethod, 'topological_network_tobler');
  assert.equal((result.annotations ?? {}).slope, 'applied-tobler');
});

test('fallback honesty: fetch failure returns labeled deterministic fallback', async () => {
  clearWalkshedCache();
  const deps = mockDeps(async () => {
    throw new Error('network down');
  });

  const result = await computeNetworkWalkshed({ origin: ORIGIN }, deps);

  assert.equal(result.computationMethod, 'deterministic_network_fallback');
  const ann = result.annotations ?? {};
  assert.ok(typeof ann.fallbackReason === 'string' && ann.fallbackReason.length > 0,
    'fallback must record why');
  assert.match(String(ann.model), /no network routing/);
  assert.deepEqual(result.origin, ORIGIN);
  assert.equal(result.isochrones.length, 3);
  assert.ok(result.isochrones[2].areaHectares > 0, '15-min fallback ring must have area');
});

test('empty network: labeled fallback (never presented as routed)', async () => {
  clearWalkshedCache();
  const deps = mockDeps(async () => okJson({ version: 0.6, elements: [] }));

  const result = await computeNetworkWalkshed({ origin: ORIGIN }, deps);

  assert.equal(result.computationMethod, 'deterministic_network_fallback');
  assert.equal((result.annotations ?? {}).fallbackReason, 'empty-network');
});

test('Null-Island propagates: compute rejects [0,0] before any fetch', async () => {
  clearWalkshedCache();
  await assert.rejects(
    () => computeNetworkWalkshed({ origin: [0, 0] }, mockDeps(async () => okJson({}))),
    /Null-Island/
  );
});

