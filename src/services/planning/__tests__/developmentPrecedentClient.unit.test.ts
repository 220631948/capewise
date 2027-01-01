/**
 * ============================================================
 * FILE: src/services/planning/__tests__/developmentPrecedentClient.unit.test.ts
 * PURPOSE: Unit tests for the development-precedent client adapter — URL
 *          construction, parcel-identity extraction, and HTTP outcome mapping.
 * RESPONSIBILITIES:
 *   - Prove the erf/suburb pair is required before any request fires.
 *   - Prove 200 maps to 'ok', 502/504 with an UPSTREAM_UNAVAILABLE body maps
 *     to 'unavailable' (never to an empty history), 401/403 map to their
 *     own states, and network failure maps to 'offline'.
 * ARCHITECTURE ROLE:
 *   Focused node --test suite; injects fetchImpl/getToken so no Firebase or
 *   network is touched.
 * CHANGE NOTES:
 *   - 2026-12-01: Initial release alongside the drawer wiring.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDevelopmentPrecedentUrl,
  extractParcelIdentity,
  fetchDevelopmentPrecedent,
} from '../developmentPrecedentClient.ts';

const TOKEN = async () => 'test-token';

function mockFetch(status: number, body: unknown): typeof fetch {
  return (async () => ({
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

test('url requires both erf number and suburb', () => {
  assert.equal(buildDevelopmentPrecedentUrl({ sg26: 'C1', erfNumber: null, suburb: 'X' }), null);
  assert.equal(buildDevelopmentPrecedentUrl({ sg26: 'C1', erfNumber: '123', suburb: null }), null);
  const url = buildDevelopmentPrecedentUrl({ sg26: 'C0670013000204880000000000', erfNumber: '20488-RE', suburb: 'HUNTERS CREEK' });
  assert.ok(url!.startsWith('/api/planning/parcels/C0670013000204880000000000/development-precedent?'));
  assert.ok(url!.includes('erfNumber=20488-RE'));
  assert.ok(url!.includes('suburb=HUNTERS+CREEK'));
});

test('identity extraction falls back across cadastral property spellings', () => {
  type ParcelFeatureArg = Parameters<typeof extractParcelIdentity>[0];
  const feature = {
    id: 'fallback-id',
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
    properties: {},
  } as unknown as ParcelFeatureArg;
  assert.deepEqual(extractParcelIdentity(feature), {
    sg26: 'fallback-id',
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
  });

  const withProps = {
    id: 'x',
    erfNumber: '',
    properties: { SG26_CODE: 'C067', erfNumber: '1293', suburb: 'SCOTTSDENE' },
  } as unknown as ParcelFeatureArg;
  assert.deepEqual(extractParcelIdentity(withProps), {
    sg26: 'C067',
    erfNumber: '1293',
    suburb: 'SCOTTSDENE',
  });
});

test('200 maps to ok with the service result', async () => {
  const result = { evidenceTier: 'TIER_1_OFFICIAL_REGISTER', records: [{ caseId: '1' }] };
  const outcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '20488', suburb: 'HUNTERS CREEK' },
    { fetchImpl: mockFetch(200, { data: result }), getToken: TOKEN },
  );
  assert.equal(outcome.kind, 'ok');
  if (outcome.kind === 'ok') assert.equal(outcome.result.records.length, 1);
});

test('502 with an UPSTREAM_UNAVAILABLE body maps to unavailable, not empty history', async () => {
  const result = { evidenceTier: 'UPSTREAM_UNAVAILABLE', records: [], unavailableReason: 'upstream_error' };
  const outcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '20488', suburb: 'HUNTERS CREEK' },
    { fetchImpl: mockFetch(502, { code: 'UPSTREAM_UNAVAILABLE', data: result }), getToken: TOKEN },
  );
  assert.equal(outcome.kind, 'unavailable');
  if (outcome.kind === 'unavailable') assert.equal(outcome.result.evidenceTier, 'UPSTREAM_UNAVAILABLE');
});

test('401 and 403 map to unauthorized and forbidden', async () => {
  const unauth = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: mockFetch(401, { code: 'UNAUTHENTICATED' }), getToken: TOKEN },
  );
  assert.equal(unauth.kind, 'unauthorized');
  const forb = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: mockFetch(403, {}), getToken: TOKEN },
  );
  assert.equal(forb.kind, 'forbidden');
});

test('network failure maps to offline', async () => {
  const failing = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
  const outcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: failing, getToken: TOKEN },
  );
  assert.equal(outcome.kind, 'offline');
});

test('missing identity never fires a request', async () => {
  let called = false;
  const spy = (async () => { called = true; return { status: 200, json: async () => ({}) }; }) as unknown as typeof fetch;
  const outcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: null, suburb: null },
    { fetchImpl: spy, getToken: TOKEN },
  );
  assert.equal(called, false);
  assert.equal(outcome.kind, 'error');
});

test('the Authorization header carries the Firebase ID token', async () => {
  let seenAuth: string | undefined;
  const spy = (async (_url: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined;
    seenAuth = headers?.Authorization;
    return { status: 200, json: async () => ({ data: { evidenceTier: 'NO_RECORD_ON_REGISTER', records: [] } }) };
  }) as unknown as typeof fetch;
  await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: spy, getToken: TOKEN },
  );
  assert.equal(seenAuth, 'Bearer test-token');
});

test('external AbortSignal aborts the forwarded fetch signal cleanly', async () => {
  const externalController = new AbortController();
  let receivedSignal: AbortSignal | undefined;

  const spy = (async (_url: any, init: any) => {
    receivedSignal = init?.signal;
    return await new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  }) as unknown as typeof fetch;

  const promise = fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: spy, getToken: TOKEN, signal: externalController.signal },
  );

  // Wait a microtask for getToken() to resolve before aborting
  await Promise.resolve();
  externalController.abort();

  const outcome = await promise;
  assert.equal(receivedSignal?.aborted, true, 'forwarded fetch signal must abort when external signal aborts');
  assert.equal(outcome.kind, 'offline');
});

test('missing or blank token routes only to public /summary endpoint and falls back to unauthorized on non-200', async () => {
  const requestedUrls: string[] = [];
  const spy = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return { status: 429, json: async () => ({}) };
  }) as unknown as typeof fetch;

  const missingOutcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: spy, getToken: async () => null },
  );
  assert.equal(missingOutcome.kind, 'unauthorized');

  const blankOutcome = await fetchDevelopmentPrecedent(
    { sg26: 'C1', erfNumber: '1', suburb: 'X' },
    { fetchImpl: spy, getToken: async () => '   ' },
  );
  assert.equal(blankOutcome.kind, 'unauthorized');
  assert.equal(requestedUrls.length, 2);
  assert.ok(
    requestedUrls.every((u) => u.includes('/development-precedent/summary?')),
    'guest requests must target public /summary endpoint only',
  );
});
