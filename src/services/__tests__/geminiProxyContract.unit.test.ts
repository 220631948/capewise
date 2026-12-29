/**
 * ============================================================
 * FILE: src/services/__tests__/geminiProxyContract.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying the unified /api/gemini client contract across
 *   Market Chat (geminiService.streamMarketChat), Site Assembly
 *   (siteAssemblyService.generateStatutoryFeasibility), and Firebase AI
 *   proxy fallback (firebaseAi.generateContent / firebaseAi.streamContent).
 *
 * RESPONSIBILITIES:
 *   - Verify streamMarketChat sends Bearer auth, payload.message, scrubbed
 *     features (zero raw PII keys), bounded prompt <= 8000 chars, and stream: true
 *   - Verify streamMarketChat streams SSE tokens and never yields zero chunks on
 *     HTTP 400, 401, 429, 503, or { fallback: true, text: null }
 *   - Verify streamMarketChat honors AbortSignal cancellation mid-stream
 *   - Verify generateStatutoryFeasibility returns live parsed JSON with
 *     isOfflineFallback: false when authenticated and falls back cleanly for
 *     guests, 401, missing key, or invalid JSON
 *   - Verify firebaseAi.generateContent and firebaseAi.streamContent attach
 *     Bearer auth, send valid contract payloads, and flush trailing SSE buffers
 *
 * ARCHITECTURE ROLE:
 *   Client-side contract test suite executed via `npx tsx --test`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/firebase, @/services/geminiService, @/services/siteAssemblyService, @/lib/firebaseAi
 *
 * DATA FLOW:
 *   Input:  Stubbed Firebase auth currentUser and globalThis.fetch responses
 *   Output: Assertions on request headers, JSON bodies, streamed chunks, and fallbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify unified Gemini proxy contract and SSE streaming.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auth } from '@/lib/firebase';
import {
  geminiService,
  buildBoundedMarketChatPrompt,
} from '@/services/geminiService';
import {
  generateStatutoryFeasibility,
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
} from '@/services/siteAssemblyService';
import { firebaseAi } from '@/lib/firebaseAi';
import { GEMINI_MAX_PROMPT_CHARS } from '@/types/geminiProxy';
import type { AssembledParcel } from '@/types/siteAssembly';

async function withMockUser<T>(
  idToken: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  const originalDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const mockUser = idToken
    ? ({
        uid: 'analyst-test-uid',
        getIdToken: async () => idToken,
      } as unknown as typeof auth.currentUser)
    : null;

  Object.defineProperty(auth, 'currentUser', {
    value: mockUser,
    configurable: true,
    writable: true,
  });

  try {
    return await fn();
  } finally {
    if (originalDesc) {
      Object.defineProperty(auth, 'currentUser', originalDesc);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
  }
}

function createSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

const SAMPLE_PARCELS: AssembledParcel[] = [
  {
    id: 'p-1',
    erfNumber: '1001',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 3200000,
    geometry: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.46, -33.98],
            [18.47, -33.98],
            [18.47, -33.99],
            [18.46, -33.99],
            [18.46, -33.98],
          ],
        ],
      },
      properties: {},
    },
  },
];

describe('geminiService.streamMarketChat unified contract', () => {
  it('sends Bearer token, payload.message, scrubbed features, bounded prompt <= 8000 chars, and streams SSE chunks', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: { action: string; payload: { message: string; prompt: string; stream?: boolean } } | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as typeof capturedBody;
      return createSseResponse([
        'data: {"text":"Claremont SR1 "}\n\n',
        'data: {"text":"shows steady demand."}\n\n',
        'data: [DONE]\n\n',
      ]);
    }) as typeof fetch;

    try {
      await withMockUser('signed-in-analyst-token', async () => {
        const verboseFeatures = Array.from({ length: 50 }, (_, idx) => ({
          id: `erf-${idx}`,
          erfNumber: String(1000 + idx),
          zoning: 'SR1',
          owner: 'Private Person',
          ownerName: 'Jane Private',
          ownerType: 'INDIVIDUAL',
          ownershipCategory: 'Freehold',
          idNumber: '8501015024088',
          description: 'D'.repeat(240),
          properties: {
            erfNumber: String(1000 + idx),
            owner: 'Nested Owner',
            ownerName: 'Nested Name',
            ownerType: 'TRUST',
            ownershipCategory: 'Sectional',
            idNumber: '9001015009081',
          },
        }));

        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat(
          'What is the zoning trend here?',
          {
            suburb: 'Claremont',
            owner: 'Top Level Owner',
            features: verboseFeatures,
            chatHistory: 'user: hi\nai: hello '.repeat(120),
          },
        )) {
          chunks.push(chunk);
        }

        assert.equal(chunks.join(''), 'Claremont SR1 shows steady demand.');
        assert.equal(capturedHeaders['Authorization'], 'Bearer signed-in-analyst-token');
        assert.ok(capturedBody);
        assert.equal(capturedBody.action, 'chat');
        assert.equal(capturedBody.payload.message, 'What is the zoning trend here?');
        assert.equal(capturedBody.payload.stream, true);
        assert.ok(
          capturedBody.payload.prompt.length <= GEMINI_MAX_PROMPT_CHARS,
          `Expected prompt length <= ${GEMINI_MAX_PROMPT_CHARS}, got ${capturedBody.payload.prompt.length}`,
        );

        // Verify zero raw PII keys appear anywhere in serialized prompt
        for (const piiKey of ['"owner"', '"ownerName"', '"ownerType"', '"ownershipCategory"', '"idNumber"']) {
          assert.equal(
            capturedBody.payload.prompt.includes(piiKey),
            false,
            `Serialized prompt must not contain raw PII key ${piiKey}`,
          );
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('never yields zero chunks on HTTP 400, 401, 429, 503, or missing-key fallback', async () => {
    const prevFetch = globalThis.fetch;
    const cases: Array<{ label: string; response: () => Response; expectedPattern: RegExp }> = [
      {
        label: 'HTTP 400',
        response: () =>
          new Response(JSON.stringify({ error: 'Prompt must be a string <= 8000 chars.' }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          }),
        expectedPattern: /Fallback Local Engine Response|Local/i,
      },
      {
        label: 'HTTP 401',
        response: () =>
          new Response(JSON.stringify({ error: 'Invalid or expired ID token.' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
        expectedPattern: /Fallback Local Engine Response|Local/i,
      },
      {
        label: 'HTTP 429',
        response: () =>
          new Response(JSON.stringify({ error: 'Quota exceeded', isQuotaExceeded: true }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          }),
        expectedPattern: /Quota Exceeded/i,
      },
      {
        label: 'HTTP 503',
        response: () =>
          new Response(
            JSON.stringify({
              error: 'The AI model is currently experiencing high demand. Please try again later.',
              isUnavailable: true,
            }),
            { status: 503, headers: { 'content-type': 'application/json' } },
          ),
        expectedPattern: /high demand/i,
      },
      {
        label: 'Missing-key fallback JSON',
        response: () =>
          new Response(
            JSON.stringify({
              text: null,
              fallback: true,
              warning: 'Gemini API key not configured on server. Client fallback active.',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        expectedPattern: /Fallback Local Engine Response|Local/i,
      },
    ];

    try {
      await withMockUser('signed-in-analyst-token', async () => {
        for (const testCase of cases) {
          globalThis.fetch = (async () => testCase.response()) as typeof fetch;
          const chunks: string[] = [];
          for await (const chunk of geminiService.streamMarketChat('What is the price trend?', { features: [] })) {
            chunks.push(chunk);
          }
          const combined = chunks.join('');
          assert.ok(combined.length > 0, `${testCase.label} must not yield zero chunks`);
          assert.match(combined, testCase.expectedPattern, `${testCase.label} response mismatch: ${combined}`);
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('cancels an active SSE stream cleanly when AbortSignal aborts', async () => {
    const prevFetch = globalThis.fetch;
    const controller = new AbortController();

    globalThis.fetch = (async () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(encoder.encode('data: {"text":"First token "}\n\n'));
          // Keep stream open until cancelled
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    }) as typeof fetch;

    try {
      await withMockUser('signed-in-analyst-token', async () => {
        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat(
          'Tell me about zoning',
          {},
          controller.signal,
        )) {
          chunks.push(chunk);
          controller.abort();
        }
        assert.deepEqual(chunks, ['First token ']);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('buildBoundedMarketChatPrompt enforces 8000-char limit and scrubs nested PII', () => {
    const { message, prompt } = buildBoundedMarketChatPrompt('Check density', {
      ownerName: 'Hidden Owner',
      features: Array.from({ length: 50 }, (_, i) => ({
        erfNumber: String(i),
        owner: 'Secret Owner',
        idNumber: '8001015009087',
        note: 'x'.repeat(300),
      })),
    });
    assert.equal(message, 'Check density');
    assert.ok(prompt.length <= GEMINI_MAX_PROMPT_CHARS);
    assert.equal(prompt.includes('Hidden Owner'), false);
    assert.equal(prompt.includes('Secret Owner'), false);
    assert.equal(prompt.includes('8001015009087'), false);
  });
});

describe('siteAssemblyService.generateStatutoryFeasibility unified contract', () => {
  const asIs = calculateBlendedAsIsBulk(SAMPLE_PARCELS);
  const proposed = calculateScenarioBulk(600, 'MU2');
  const comparison = computeScenarioComparison(asIs, proposed);

  it('sends Bearer token + action insights + responseSchema and returns isOfflineFallback: false on valid JSON', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: {
      action: string;
      payload: { responseMimeType?: string; responseSchema?: Record<string, unknown> };
    } | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as typeof capturedBody;
      return new Response(
        JSON.stringify({
          text: JSON.stringify({
            overallFeasibilityScore: 91,
            recommendationRating: 'HIGHLY_FEASIBLE',
            summaryCommentary: 'Live AI statutory feasibility review for Erf 1001.',
            recommendedMix: [{ category: 'Mixed Use', percentage: 100, allocatedGlaSqm: 2400 }],
            statutoryHurdles: [],
            infrastructureImpact: {
              waterSewerCapacity: 'Verified capacity',
              electricalGridSupply: 'Substation headroom confirmed',
              trafficAndAccessScore: 88,
            },
            estimatedTimelineMonths: 8,
          }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withMockUser('planner-id-token', async () => {
        const report = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);
        assert.equal(report.isOfflineFallback, false);
        assert.equal(report.overallFeasibilityScore, 91);
        assert.equal(report.summaryCommentary, 'Live AI statutory feasibility review for Erf 1001.');
        assert.equal(capturedHeaders['Authorization'], 'Bearer planner-id-token');
        assert.ok(capturedBody);
        assert.equal(capturedBody.action, 'insights');
        assert.equal(capturedBody.payload.responseMimeType, 'application/json');
        assert.ok(capturedBody.payload.responseSchema);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('returns fallback report with isOfflineFallback: true for guests, HTTP 401, missing key, and invalid JSON', async () => {
    const prevFetch = globalThis.fetch;

    try {
      // 1. Guest (no token) -> should not even need fetch
      await withMockUser(null, async () => {
        const report = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);
        assert.equal(report.isOfflineFallback, true);
      });

      // 2. Signed-in with 401, missing-key fallback, or invalid JSON
      await withMockUser('planner-id-token', async () => {
        const badResponses = [
          () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'content-type': 'application/json' } }),
          () => new Response(JSON.stringify({ text: null, fallback: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
          () => new Response(JSON.stringify({ text: 'not valid json {' }), { status: 200, headers: { 'content-type': 'application/json' } }),
        ];

        for (const makeRes of badResponses) {
          globalThis.fetch = (async () => makeRes()) as typeof fetch;
          const report = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);
          assert.equal(report.isOfflineFallback, true);
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

describe('firebaseAi proxy contract (generateContent & streamContent)', () => {
  it('generateContent attaches Bearer token and sends valid action chat payload with message + prompt', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: { action: string; payload: { message: string; prompt: string } } | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as typeof capturedBody;
      return new Response(JSON.stringify({ text: 'Cloud proxy answer' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockUser('copilot-id-token', async () => {
        const text = await firebaseAi.generateContent('Summarize Woodstock industrial zoning', {
          provider: 'proxy',
          systemInstruction: 'Be concise.',
        });
        assert.equal(text, 'Cloud proxy answer');
        assert.equal(capturedHeaders['Authorization'], 'Bearer copilot-id-token');
        assert.ok(capturedBody);
        assert.equal(capturedBody.action, 'chat');
        assert.equal(capturedBody.payload.message, 'Summarize Woodstock industrial zoning');
        assert.equal(capturedBody.payload.prompt, 'Summarize Woodstock industrial zoning');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('streamContent attaches Bearer token, consumes SSE, and flushes trailing buffer without trailing newline', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: { action: string; payload: { message: string; stream?: boolean } } | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as typeof capturedBody;
      // Final chunk intentionally omits trailing newline to verify buffer flush
      return createSseResponse([
        'data: {"text":"Part 1 "}\n\n',
        'data: {"text":"Part 2 final"}',
      ]);
    }) as typeof fetch;

    try {
      await withMockUser('copilot-id-token', async () => {
        const chunks: string[] = [];
        for await (const chunk of firebaseAi.streamContent('Stream parcel summary', {
          provider: 'proxy',
        })) {
          chunks.push(chunk);
        }
        assert.deepEqual(chunks, ['Part 1 ', 'Part 2 final']);
        assert.equal(capturedHeaders['Authorization'], 'Bearer copilot-id-token');
        assert.ok(capturedBody);
        assert.equal(capturedBody.action, 'chat');
        assert.equal(capturedBody.payload.message, 'Stream parcel summary');
        assert.equal(capturedBody.payload.stream, true);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('streamContent also consumes single-object JSON responses from /api/gemini', async () => {
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ text: 'Single JSON response' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      await withMockUser('copilot-id-token', async () => {
        const chunks: string[] = [];
        for await (const chunk of firebaseAi.streamContent('Fallback JSON check', {
          provider: 'proxy',
        })) {
          chunks.push(chunk);
        }
        assert.deepEqual(chunks, ['Single JSON response']);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
