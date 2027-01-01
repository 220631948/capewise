/**
 * ============================================================
 * FILE: src/services/planning/__tests__/developmentPipelineClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for developmentPipelineClient — URL construction, pre-fetch
 *   token guard (zero unauthenticated HTTP 401 requests), Bearer auth header,
 *   and HTTP outcome mapping.
 *
 * RESPONSIBILITIES:
 *   - Verify missing/blank auth token returns { kind: 'unauthorized' } locally
 *     without invoking fetchImpl.
 *   - Verify 200, 502 UPSTREAM_UNAVAILABLE, 401, 403, and network failure map
 *     to their explicit outcome variants.
 *
 * ARCHITECTURE ROLE:
 *   Focused node:test suite using injected fetchImpl/getToken.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created alongside pre-fetch auth guard implementation.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDevelopmentPipelineUrl,
  fetchDevelopmentPipeline,
} from '../developmentPipelineClient';

const TOKEN = async () => 'test-token';
const VALID_IDENTITY = {
  sg26: 'C0160007000204880000000000',
  center: [18.4241, -33.9249] as [number, number],
  parcelKey: 9243,
};

function mockFetch(status: number, body: unknown): typeof fetch {
  return (async () => ({
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

test('buildDevelopmentPipelineUrl requires valid center coordinates', () => {
  assert.equal(buildDevelopmentPipelineUrl({ sg26: 'C1', center: null, parcelKey: null }, 250), null);
  const url = buildDevelopmentPipelineUrl(VALID_IDENTITY, 250);
  assert.ok(url?.startsWith('/api/planning/parcels/C0160007000204880000000000/development-pipeline?'));
  assert.ok(url?.includes('radiusMeters=250'));
  assert.ok(url?.includes('parcelKey=9243'));
});

test('missing or blank token routes only to public /summary endpoint and falls back to unauthorized on non-200', async () => {
  const requestedUrls: string[] = [];
  const spy = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return { status: 429, json: async () => ({}) };
  }) as unknown as typeof fetch;

  const missing = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: spy,
    getToken: async () => null,
  });
  assert.equal(missing.kind, 'unauthorized');

  const blank = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: spy,
    getToken: async () => '   ',
  });
  assert.equal(blank.kind, 'unauthorized');
  assert.equal(requestedUrls.length, 2);
  assert.ok(
    requestedUrls.every((u) => u.includes('/development-pipeline/summary?')),
    'guest requests must target public /summary endpoint only',
  );
});

test('attaches Bearer token and maps 200, 502 unavailable, 401, 403, and offline', async () => {
  let seenAuth: string | undefined;
  const okFetch = (async (_url: unknown, init?: RequestInit) => {
    seenAuth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return {
      status: 200,
      json: async () => ({
        data: { evidenceTier: 'TIER_1_OFFICIAL_REGISTER', parcelCases: [], nearbyCases: [] },
      }),
    };
  }) as unknown as typeof fetch;

  const ok = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: okFetch,
    getToken: TOKEN,
  });
  assert.equal(ok.kind, 'ok');
  assert.equal(seenAuth, 'Bearer test-token');

  const unavailable = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: mockFetch(502, { data: { evidenceTier: 'UPSTREAM_UNAVAILABLE' } }),
    getToken: TOKEN,
  });
  assert.equal(unavailable.kind, 'unavailable');

  const unauth = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: mockFetch(401, {}),
    getToken: TOKEN,
  });
  assert.equal(unauth.kind, 'unauthorized');

  const forbidden = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: mockFetch(403, {}),
    getToken: TOKEN,
  });
  assert.equal(forbidden.kind, 'forbidden');

  const offline = await fetchDevelopmentPipeline(VALID_IDENTITY, 250, {
    fetchImpl: (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch,
    getToken: TOKEN,
  });
  assert.equal(offline.kind, 'offline');
});
