/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/osmTools.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for osm_query and osm_geocoder in
 *   src/agent-core/tools/osmQuery.ts and src/agent-core/tools/osmGeocoder.ts.
 *
 * RESPONSIBILITIES:
 *   - Test Overpass QL validation, primary success, HTTP fallback mirror rotation,
 *     remark error handling, element clamping, and Tier-1 ODbL evidence
 *   - Test Nominatim forward/reverse mode exclusivity, EPSG:4326 & Null-Island
 *     rejection, HTTP errors, empty matches, limit clamping, and Tier-1 ODbL evidence
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for OpenStreetMap agent tools.
 *
 * KEY ELEMENTS:
 *   - createOsmQueryTool, createOsmGeocoderTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../osmQuery, ../osmGeocoder, ../../types
 *
 * DATA FLOW:
 *   Input: Injected mock fetch handlers for Overpass and Nominatim responses
 *   Output: ToolResult, compact payload, and EvidenceItem assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for osm_query and osm_geocoder.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentEngineDeps, AgentToolContext } from '../../types';
import { createOsmQueryTool } from '../osmQuery';
import { createOsmGeocoderTool } from '../osmGeocoder';

const CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-osm-001',
  budgetRemainingCent: 100,
};

function makeDeps(fetchImpl: typeof fetch): AgentEngineDeps {
  return {
    fetch: fetchImpl,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'id-1',
  };
}

describe('osm_query tool', () => {
  it('rejects empty Overpass QL queries before calling fetch', async () => {
    let calls = 0;
    const tool = createOsmQueryTool(
      makeDeps(async () => {
        calls += 1;
        return new Response('{}');
      }),
    );

    await assert.rejects(
      () => Promise.resolve(tool.handler({ query: '   ' }, CTX)),
      /non-empty Overpass QL/,
    );
    assert.equal(calls, 0);
  });

  it('falls back to overpass.kumi.systems when primary returns HTTP 429 and compacts elements', async () => {
    const calledUrls: string[] = [];
    const tool = createOsmQueryTool(
      makeDeps(async (url) => {
        calledUrls.push(String(url));
        if (calledUrls.length === 1) {
          return new Response('Too Many Requests', { status: 429 });
        }
        return new Response(
          JSON.stringify({
            elements: [
              { type: 'node', id: 1, lat: -33.9249, lon: 18.4241, tags: { name: 'City Hall' } },
              { type: 'way', id: 2, center: { lat: -33.925, lon: 18.425 }, tags: { highway: 'primary' } },
              { type: 'node', id: 3, lat: -33.926, lon: 18.426 },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const res = await tool.handler({ query: '[out:json];node(around:500,-33.9249,18.4241);out;', maxElements: 2 }, CTX);

    assert.deepEqual(calledUrls, [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ]);
    const payload = (res.content[1] as { type: 'json'; data: { count: number; elements: unknown[] } }).data;
    assert.equal(payload.count, 2);
    assert.equal(payload.elements.length, 2);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].source, 'osm');
    assert.equal(res.evidence[0].sourceUrl, 'https://overpass.kumi.systems/api/interpreter');
    assert.ok(res.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')));
  });

  it('throws on Overpass runtime remark without elements or when all mirrors fail', async () => {
    const remarkTool = createOsmQueryTool(
      makeDeps(async () => new Response(JSON.stringify({ remark: 'runtime error: Query timed out' }), { status: 200 })),
    );
    await assert.rejects(
      () => Promise.resolve(remarkTool.handler({ query: '[out:json];node;out;' }, CTX)),
      /Overpass runtime remark/,
    );

    const downTool = createOsmQueryTool(
      makeDeps(async () => new Response('Unavailable', { status: 503 })),
    );
    await assert.rejects(
      () => Promise.resolve(downTool.handler({ query: '[out:json];node;out;' }, CTX)),
      /Overpass HTTP 503/,
    );
  });
});

describe('osm_geocoder tool', () => {
  it('enforces mutually exclusive forward vs reverse inputs and EPSG:4326 / Null-Island guards', async () => {
    let fetchCalls = 0;
    const tool = createOsmGeocoderTool(
      makeDeps(async () => {
        fetchCalls += 1;
        return new Response('[]', { status: 200 });
      }),
    );

    await assert.rejects(() => Promise.resolve(tool.handler({}, CTX)), /requires a `query` string or a `lat`\+`lon`/);
    await assert.rejects(
      () => Promise.resolve(tool.handler({ query: 'Cape Town', lat: -33.92, lon: 18.42 }, CTX)),
      /not both/,
    );
    await assert.rejects(
      () => Promise.resolve(tool.handler({ lat: 0, lon: 0 }, CTX)),
      /Null-Island/,
    );
    await assert.rejects(
      () => Promise.resolve(tool.handler({ lat: -95, lon: 18.42 }, CTX)),
      /out of EPSG:4326 range/,
    );
    await assert.rejects(
      () => Promise.resolve(tool.handler({ lat: Number.NaN, lon: 18.42 }, CTX)),
      /finite numeric/,
    );
    assert.equal(fetchCalls, 0);
  });

  it('executes forward search with clamped limit and emits Tier-1 ODbL evidence', async () => {
    let seenUrl = '';
    const tool = createOsmGeocoderTool(
      makeDeps(async (url) => {
        seenUrl = String(url);
        return new Response(
          JSON.stringify([
            {
              place_id: 10,
              osm_type: 'relation',
              osm_id: 79604,
              lat: '-33.9248685',
              lon: '18.4240553',
              display_name: 'Cape Town, Western Cape, South Africa',
              category: 'boundary',
              type: 'administrative',
              importance: 0.85,
            },
          ]),
          { status: 200 },
        );
      }),
    );

    const res = await tool.handler({ query: 'Cape Town', limit: 25 }, CTX);
    assert.ok(seenUrl.includes('/search?format=jsonv2&limit=5&q=Cape%20Town'));
    const data = (res.content[1] as { type: 'json'; data: { mode: string; count: number; results: Array<{ lat: number; lon: number }> } }).data;
    assert.equal(data.mode, 'forward');
    assert.equal(data.count, 1);
    assert.equal(data.results[0].lat, -33.9248685);
    assert.equal(data.results[0].lon, 18.4240553);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].source, 'osm');
    assert.ok(res.evidence[0].assertions.some((a) => a.includes('ODbL')));
  });

  it('executes reverse geocoding and fails cleanly on Nominatim error payload or HTTP error', async () => {
    const okTool = createOsmGeocoderTool(
      makeDeps(async () =>
        new Response(
          JSON.stringify({
            place_id: 11,
            osm_type: 'way',
            osm_id: 500,
            lat: '-33.9255',
            lon: '18.4247',
            display_name: 'Darling Street, Cape Town',
            category: 'highway',
            type: 'secondary',
          }),
          { status: 200 },
        ),
      ),
    );
    const okRes = await okTool.handler({ lat: -33.9255, lon: 18.4247 }, CTX);
    const okData = (okRes.content[1] as { type: 'json'; data: { mode: string; count: number } }).data;
    assert.equal(okData.mode, 'reverse');
    assert.equal(okData.count, 1);

    const errPayloadTool = createOsmGeocoderTool(
      makeDeps(async () => new Response(JSON.stringify({ error: 'Unable to geocode' }), { status: 200 })),
    );
    await assert.rejects(
      () => Promise.resolve(errPayloadTool.handler({ lat: -33.9255, lon: 18.4247 }, CTX)),
      /could not reverse-geocode/,
    );

    const httpErrTool = createOsmGeocoderTool(
      makeDeps(async () => new Response('Rate limited', { status: 429 })),
    );
    await assert.rejects(
      () => Promise.resolve(httpErrTool.handler({ query: 'Sea Point' }, CTX)),
      /Nominatim HTTP 429/,
    );
  });
});
