/**
 * ============================================================
 * FILE: src/services/__tests__/geminiService.insights.unit.test.ts
 * PURPOSE:
 *   Behavioral unit tests for parcel insights prompt bounding, PII scrubbing,
 *   HTTP 429 quota warning handling (including empty/non-JSON bodies),
 *   guest/401 & firebase-ai fallback preservation, and AbortSignal cancellation
 *   in `geminiService.streamParcelInsights`.
 *
 * RESPONSIBILITIES:
 *   - Verify `buildBoundedParcelInsightsPrompt` and `streamParcelInsights` keep
 *     oversized parcel/context payloads <= 7,800 characters and scrub owner PII.
 *   - Verify HTTP 429 responses (JSON, non-JSON, empty) and `isQuotaExceeded`
 *     yield the quota warning without falling back to `streamLocalParcelInsights`.
 *   - Verify HTTP 401 still falls back to `streamLocalParcelInsights` and
 *     `firebase-ai` falls back to `/api/gemini` on non-abort SDK errors.
 *   - Verify `AbortSignal` cancels in-flight `/api/gemini` requests and exits
 *     cleanly during pre-abort, `resolveIdToken`, `fetch`, and `response.json()`
 *     without rendering stale local fallback output.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - `buildBoundedParcelInsightsPrompt` unit tests
 *   - `geminiService.streamParcelInsights` HTTP 429, 401, firebase-ai, and abort tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geminiService
 *   - @/lib/firebase, @/lib/firebaseAi
 *   - @/types/domain
 *
 * DATA FLOW:
 *   Input:  Oversized/PII parcel fixtures, mocked fetch/auth/firebaseAi, AbortController
 *   Output: Assertions on prompt length, scrubbed fields, yielded chunks, and fetch signals
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for parcel insights prompt bounding, HTTP 429
 *     handling, and AbortSignal cancellation.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { auth } from '@/lib/firebase';
import { firebaseAi } from '@/lib/firebaseAi';
import {
  buildBoundedParcelInsightsPrompt,
  geminiService,
  type ParcelInsightsContext,
} from '@/services/geminiService';
import type { ParcelRecord } from '@/types/domain';

async function collectChunks(gen: AsyncGenerator<string, void, unknown>): Promise<string[]> {
  const chunks: string[] = [];
  for await (const chunk of gen) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('buildBoundedParcelInsightsPrompt', () => {
  it('bounds oversized parcel geometry and context payloads to <= 7,800 chars and scrubs POPIA owner PII', () => {
    const hugePolygon = Array.from({ length: 1500 }, (_, i) => [
      18.4 + i * 0.0001,
      -33.9 - i * 0.0001,
    ]);

    const oversizedParcel = {
      id: 'erf-9001',
      erfNumber: '9001',
      suburb: 'Sea Point',
      municipality: 'City of Cape Town',
      zoning: 'GR4',
      areaSqm: 1250,
      municipalValuation: 14500000,
      address: '42 Main Road, Sea Point',
      // PII fields that must never leak into the prompt
      owner: 'Thabo Mbeki Private Trust',
      ownerName: 'Thabo Mbeki',
      ownerType: 'INDIVIDUAL',
      ownershipCategory: 'PRIVATE',
      idNumber: '7801015009081',
      owner_id: 'uid-secret-999',
      owner_email: 'owner@private-example.co.za',
      titleDeedNumber: 'T12345/2021',
      bondAmount: 8500000,
      OWNER_NAME: 'UPPERCASE SECRET OWNER',
      // Oversized raw geometry & extra noise
      geometry: {
        type: 'Polygon',
        coordinates: [hugePolygon],
      },
      rawProperties: {
        hugeBlob: 'X'.repeat(20_000),
      },
    } as unknown as Partial<ParcelRecord>;

    const oversizedContext: ParcelInsightsContext = {
      valuationResult: {
        estimatedValue: 15200000,
        market_value_zar: 15200000,
        confidenceScore: 0.87,
        confidenceCategory: 'High',
        valuationMethod: 'Comparable Sales Hedonic',
        keyDrivers: Array.from({ length: 30 }, (_, i) => `Driver ${i}: ${'detail '.repeat(30)}`),
        rawComparables: Array.from({ length: 50 }, (_, i) => ({
          id: `comp-${i}`,
          notes: 'Y'.repeat(300),
        })),
      },
      riskAssessment: {
        overall_risk_score: 34,
        risk_level: 'Moderate',
        flood_risk: 'Low',
        wildfire_risk: 'Moderate',
        risk_factors: Array.from({ length: 25 }, (_, i) => ({
          factor: `Constraint ${i}`,
          severity: 'medium',
          score: i,
          longNarrative: 'Z'.repeat(400),
        })),
      },
      solarPotential: {
        maxArrayPanelsCount: 48,
        maxArrayAreaMeters2: 92.5,
        hugeRoofSegments: Array.from({ length: 200 }, (_, i) => ({ seg: i, area: 12.3 })),
      },
      nearbyPlaces: Array.from({ length: 30 }, (_, i) => ({
        displayName: `Amenity ${i} ${'Name'.repeat(30)}`,
        type: 'restaurant',
        extraPayload: 'W'.repeat(400),
      })),
      elevation: 18.4,
    };

    const prompt = buildBoundedParcelInsightsPrompt(oversizedParcel, oversizedContext);

    assert.ok(
      prompt.length <= 7800,
      `Expected prompt length <= 7800, got ${prompt.length}`,
    );
    assert.ok(prompt.includes('9001'), 'must retain erf number');
    assert.ok(prompt.includes('Sea Point'), 'must retain suburb');
    assert.ok(prompt.includes('GR4'), 'must retain zoning');
    assert.ok(prompt.includes('15200000'), 'must retain summarized valuation');
    assert.ok(prompt.includes('34'), 'must retain summarized risk score');
    assert.ok(prompt.includes('48'), 'must retain summarized solar panels');
    assert.ok(prompt.includes('18 meters'), 'must retain summarized elevation');

    // Verify zero PII leakage
    for (const secret of [
      'Thabo Mbeki',
      '7801015009081',
      'uid-secret-999',
      'owner@private-example.co.za',
      'T12345/2021',
      '8500000',
      'UPPERCASE SECRET OWNER',
    ]) {
      assert.ok(!prompt.includes(secret), `Prompt must not contain PII value: ${secret}`);
    }
  });

  it('drops optional context sections progressively when tight maxChars limit is enforced', () => {
    const parcel = {
      id: 'erf-55',
      erfNumber: '55',
      suburb: 'Claremont',
      zoning: 'SR1',
      address: 'A'.repeat(200),
    } as unknown as Partial<ParcelRecord>;

    const context: ParcelInsightsContext = {
      valuationResult: { estimatedValue: 5000000, valuationMethod: 'AVM', keyDrivers: ['D1', 'D2', 'D3'] },
      riskAssessment: { overall_risk_score: 20, summary: 'Low overall risk in Claremont.' },
      solarPotential: { maxArrayPanelsCount: 24, maxArrayAreaMeters2: 45 },
      nearbyPlaces: [
        { displayName: 'Cavendish Square', type: 'shopping_mall' },
        { displayName: 'Claremont Station', type: 'train_station' },
      ],
      elevation: 44,
    };

    const prompt = buildBoundedParcelInsightsPrompt(parcel, context, 550);
    assert.ok(prompt.length <= 550, `Expected prompt length <= 550, got ${prompt.length}`);
    assert.ok(prompt.includes('erf-55'));
  });
});

describe('geminiService.streamParcelInsights HTTP 429, fallback, and AbortSignal handling', () => {
  it('sends a bounded <= 7,800 char scrubbed prompt to /api/gemini and yields data.text on HTTP 200', async () => {
    const prevFetch = globalThis.fetch;
    let capturedBody: { action?: string; payload?: { prompt?: string } } | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: '### AI Summary\nStrong yield.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const parcel = {
        id: 'erf-200',
        erfNumber: '200',
        zoning: 'MU2',
        owner: 'Sensitive Owner Name',
        geometry: {
          type: 'Polygon',
          coordinates: [Array.from({ length: 1200 }, (_, i) => [18.42 + i * 0.0001, -33.92])],
        },
      } as unknown as Partial<ParcelRecord>;

      const chunks = await collectChunks(geminiService.streamParcelInsights(parcel));
      assert.deepStrictEqual(chunks, ['### AI Summary\nStrong yield.']);
      assert.ok(capturedBody, 'fetch must be called');
      assert.strictEqual(capturedBody!.action, 'insights');
      const sentPrompt = capturedBody!.payload?.prompt ?? '';
      assert.ok(sentPrompt.length > 0 && sentPrompt.length <= 7800);
      assert.ok(!sentPrompt.includes('Sensitive Owner Name'));
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('yields quota warning on HTTP 429 with JSON body without falling back to streamLocalParcelInsights', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    let localFallbackCalled = false;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'LOCAL FALLBACK SHOULD NOT RUN';
    }) as typeof geminiService.streamLocalParcelInsights;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ isQuotaExceeded: true, error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const chunks = await collectChunks(
        geminiService.streamParcelInsights({ id: 'erf-429', erfNumber: '429' }),
      );
      assert.strictEqual(localFallbackCalled, false, 'must not call streamLocalParcelInsights on 429');
      assert.strictEqual(chunks.length, 1);
      assert.ok(chunks[0].includes('Quota Limit Reached'));
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
    }
  });

  it('yields quota warning on HTTP 429 with empty or non-JSON body without throwing or falling back', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    let localFallbackCalled = false;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'LOCAL FALLBACK SHOULD NOT RUN';
    }) as typeof geminiService.streamLocalParcelInsights;

    try {
      for (const body of ['', 'Too Many Requests - Retry Later']) {
        globalThis.fetch = (async () =>
          new Response(body, {
            status: 429,
            headers: { 'Content-Type': 'text/plain' },
          })) as typeof fetch;

        const chunks = await collectChunks(
          geminiService.streamParcelInsights({ id: 'erf-429-text', erfNumber: '429' }),
        );
        assert.strictEqual(localFallbackCalled, false, 'must not call streamLocalParcelInsights on non-JSON 429');
        assert.strictEqual(chunks.length, 1);
        assert.ok(chunks[0].includes('Quota Limit Reached'));
      }
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
    }
  });

  it('preserves HTTP 401 fallback to streamLocalParcelInsights', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    let localFallbackCalled = false;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'Local deterministic insight for guest';
    }) as typeof geminiService.streamLocalParcelInsights;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const chunks = await collectChunks(
        geminiService.streamParcelInsights({ id: 'erf-401', erfNumber: '401' }),
      );
      assert.strictEqual(localFallbackCalled, true);
      assert.deepStrictEqual(chunks, ['Local deterministic insight for guest']);
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
    }
  });

  it('preserves firebase-ai proxy fallback when Firebase AI SDK throws a non-abort error', async () => {
    const prevFetch = globalThis.fetch;
    const prevFirebaseStream = firebaseAi.streamContent;

    // eslint-disable-next-line require-yield
    firebaseAi.streamContent = (async function* () {
      throw new Error('On-device model unavailable');
    }) as typeof firebaseAi.streamContent;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ text: 'Proxy fallback insight' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const chunks = await collectChunks(
        geminiService.streamParcelInsights(
          { id: 'erf-fb', erfNumber: '77' },
          undefined,
          { provider: 'firebase-ai' },
        ),
      );
      assert.deepStrictEqual(chunks, ['Proxy fallback insight']);
    } finally {
      globalThis.fetch = prevFetch;
      firebaseAi.streamContent = prevFirebaseStream;
    }
  });

  it('exits immediately without calling fetch when signal is already aborted', async () => {
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ text: 'Should not run' }), { status: 200 });
    }) as typeof fetch;

    try {
      const controller = new AbortController();
      controller.abort();

      const chunks = await collectChunks(
        geminiService.streamParcelInsights(
          { id: 'erf-preabort', erfNumber: '10' },
          undefined,
          { signal: controller.signal },
        ),
      );
      assert.strictEqual(fetchCalls, 0);
      assert.deepStrictEqual(chunks, []);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('forwards AbortSignal to fetch and returns cleanly on abort without falling back to local insights', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    let localFallbackCalled = false;
    let receivedSignal: AbortSignal | undefined;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'STALE LOCAL FALLBACK';
    }) as typeof geminiService.streamLocalParcelInsights;

    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      receivedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as typeof fetch;

    try {
      const controller = new AbortController();
      const streamPromise = collectChunks(
        geminiService.streamParcelInsights(
          { id: 'erf-abort-fetch', erfNumber: '11' },
          undefined,
          { signal: controller.signal },
        ),
      );

      // Let resolveIdToken microtask complete and reach fetch()
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(receivedSignal, controller.signal, 'signal must be passed to fetch');

      controller.abort();
      const chunks = await streamPromise;

      assert.deepStrictEqual(chunks, []);
      assert.strictEqual(localFallbackCalled, false, 'must not fall back to local insights on abort');
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
    }
  });

  it('exits cleanly if signal aborts while resolveIdToken is pending', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    const originalDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    let fetchCalls = 0;
    let localFallbackCalled = false;
    let resolveToken!: (token: string) => void;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'STALE LOCAL FALLBACK';
    }) as typeof geminiService.streamLocalParcelInsights;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ text: 'Should not run' }), { status: 200 });
    }) as typeof fetch;

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({
        getIdToken: () =>
          new Promise<string>((resolve) => {
            resolveToken = resolve;
          }),
      }),
    });

    try {
      const controller = new AbortController();
      const streamPromise = collectChunks(
        geminiService.streamParcelInsights(
          { id: 'erf-abort-token', erfNumber: '12' },
          undefined,
          { signal: controller.signal },
        ),
      );

      await new Promise((r) => setTimeout(r, 10));
      controller.abort();
      resolveToken('mock-token');

      const chunks = await streamPromise;
      assert.deepStrictEqual(chunks, []);
      assert.strictEqual(fetchCalls, 0);
      assert.strictEqual(localFallbackCalled, false);
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
      if (originalDescriptor) {
        Object.defineProperty(auth, 'currentUser', originalDescriptor);
      } else {
        delete (auth as unknown as Record<string, unknown>).currentUser;
      }
    }
  });

  it('exits cleanly if signal aborts while response.json() is pending', async () => {
    const prevFetch = globalThis.fetch;
    const prevLocal = geminiService.streamLocalParcelInsights;
    let localFallbackCalled = false;
    let resolveJson!: (val: unknown) => void;

    geminiService.streamLocalParcelInsights = (async function* () {
      localFallbackCalled = true;
      yield 'STALE LOCAL FALLBACK';
    }) as typeof geminiService.streamLocalParcelInsights;

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: () =>
          new Promise((resolve) => {
            resolveJson = resolve;
          }),
      }) as unknown as Response) as typeof fetch;

    try {
      const controller = new AbortController();
      const streamPromise = collectChunks(
        geminiService.streamParcelInsights(
          { id: 'erf-abort-json', erfNumber: '13' },
          undefined,
          { signal: controller.signal },
        ),
      );

      await new Promise((r) => setTimeout(r, 10));
      controller.abort();
      resolveJson({ text: 'Late stale text' });

      const chunks = await streamPromise;
      assert.deepStrictEqual(chunks, []);
      assert.strictEqual(localFallbackCalled, false);
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalParcelInsights = prevLocal;
    }
  });
});
