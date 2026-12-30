/**
 * ============================================================
 * FILE: src/services/__tests__/geminiProxyContract.unit.test.ts
 * PURPOSE:
 *   Client-side contract unit tests covering the unified /api/gemini proxy
 *   across Market Chat (geminiService.streamMarketChat), Site Assembly
 *   (siteAssemblyService.generateStatutoryFeasibility), and Firebase AI
 *   proxy fallback (firebaseAi.generateContent & firebaseAi.streamContent).
 *
 * RESPONSIBILITIES:
 *   - Verify Bearer ID token attachment and typed request payloads across
 *     all three client surfaces.
 *   - Verify PII fields (owner, ownerName, ownerType, ownershipCategory,
 *     idNumber) are stripped from Market Chat viewportStats and features
 *     before serialization, and that payload.prompt stays <= 8000 chars.
 *   - Verify SSE parsing, trailing buffer flushing on stream end, JSON
 *     fallback parsing, AbortSignal cancellation, and HTTP 400/401/429/503
 *     handling without yielding zero chunks in Market Chat.
 *   - Verify Site Assembly live JSON parsing (isOfflineFallback: false) and
 *     guest / 401 / missing-key / invalid-JSON fallbacks (isOfflineFallback: true).
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/firebase (auth stubbing)
 *   - @/services/geminiService
 *   - @/services/siteAssemblyService
 *   - @/lib/firebaseAi
 *   - @/types/geminiProxy
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for unified Gemini proxy contract and SSE streaming.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auth } from '@/lib/firebase';
import { geminiService } from '@/services/geminiService';
import {
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
  generateStatutoryFeasibility,
} from '@/services/siteAssemblyService';
import { firebaseAi } from '@/lib/firebaseAi';
import { GEMINI_MAX_PROMPT_LENGTH } from '@/types/geminiProxy';
import type { AssembledParcel } from '@/types/siteAssembly';

function setMockUser(token: string | null) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  Object.defineProperty(auth, 'currentUser', {
    value: token
      ? {
          uid: 'analyst-1',
          getIdToken: async () => token,
        }
      : null,
    configurable: true,
    writable: true,
  });
  return () => {
    if (prevDescriptor) {
      Object.defineProperty(auth, 'currentUser', prevDescriptor);
    } else {
      Object.defineProperty(auth, 'currentUser', {
        value: null,
        configurable: true,
        writable: true,
      });
    }
  };
}

function createSseResponse(chunks: string[], status = 200): Response {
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
    status,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

const SAMPLE_PARCELS: AssembledParcel[] = [
  {
    id: 'p-1',
    erfNumber: '1042',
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

describe('geminiService.streamMarketChat contract & SSE streaming', () => {
  it('sends Bearer token, payload.message, stream: true, scrubs PII, caps prompt <= 8000 chars, and flushes trailing SSE chunk', async () => {
    const restoreUser = setMockUser('id-token-market');
    const prevFetch = globalThis.fetch;

    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: { message?: string; prompt?: string; stream?: boolean };
    } = {};

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      // Final chunk intentionally omits trailing newline to verify buffer flush
      return createSseResponse([
        'data: {"text":"Sea Point "}\n\n',
        'data: {"text":"shows strong "}\n\n',
        'data: {"text":"GR4 demand."}',
      ]);
    }) as typeof fetch;

    try {
      const largeFeatures = Array.from({ length: 50 }, (_, idx) => ({
        erfNumber: String(1000 + idx),
        suburb: 'Sea Point',
        zoning: 'GR4',
        owner: `Private Owner ${idx}`,
        ownerName: `Jane Doe ${idx}`,
        ownerType: 'INDIVIDUAL',
        ownershipCategory: 'FREEHOLD',
        idNumber: `85010150240${String(idx).padStart(2, '0')}`,
        notes: 'A'.repeat(220),
        properties: {
          owner: `Nested Owner ${idx}`,
          idNumber: '9001015000081',
          zoning: 'GR4',
        },
      }));

      const chunks: string[] = [];
      for await (const chunk of geminiService.streamMarketChat(
        'What are the zoning trends here?',
        {
          suburb: 'Sea Point',
          owner: 'Top Level Owner',
          features: largeFeatures,
        },
      )) {
        chunks.push(chunk);
      }

      assert.equal(chunks.join(''), 'Sea Point shows strong GR4 demand.');
      assert.equal(capturedHeaders?.Authorization, 'Bearer id-token-market');
      assert.equal(capturedBody.action, 'chat');
      assert.equal(capturedBody.payload?.message, 'What are the zoning trends here?');
      assert.equal(capturedBody.payload?.stream, true);
      const serializedPrompt = capturedBody.payload?.prompt ?? '';
      assert.ok(
        serializedPrompt.length <= GEMINI_MAX_PROMPT_LENGTH,
        `Prompt length ${serializedPrompt.length} exceeded ${GEMINI_MAX_PROMPT_LENGTH}`,
      );

      // Verify zero raw PII keys leaked into the serialized prompt
      for (const piiKey of ['"owner"', '"ownerName"', '"ownerType"', '"ownershipCategory"', '"idNumber"']) {
        assert.ok(
          !serializedPrompt.includes(piiKey),
          `Serialized Market Chat prompt must not contain PII key ${piiKey}`,
        );
      }
      assert.ok(!serializedPrompt.includes('Jane Doe'));
      assert.ok(!serializedPrompt.includes('Private Owner'));
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });

  it('never yields zero chunks on HTTP 400, 429, 503, or { fallback: true, text: null }', async () => {
    const restoreUser = setMockUser('id-token-market');
    const prevFetch = globalThis.fetch;

    const cases: Array<{ name: string; response: () => Response; expectedSubstring: string }> = [
      {
        name: 'HTTP 400',
        response: () =>
          new Response(JSON.stringify({ error: 'Message required as string <= 4000 chars.' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedSubstring: 'Local Market Analysis',
      },
      {
        name: 'HTTP 429',
        response: () =>
          new Response(JSON.stringify({ error: 'Quota exceeded', isQuotaExceeded: true }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedSubstring: 'AI Quota Exceeded',
      },
      {
        name: 'HTTP 503',
        response: () =>
          new Response(JSON.stringify({ error: 'High demand', isUnavailable: true }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedSubstring: 'AI Service Temporarily Busy',
      },
      {
        name: 'Missing-key fallback JSON',
        response: () =>
          new Response(JSON.stringify({ text: null, fallback: true, warning: 'No key' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedSubstring: 'Local Market Analysis',
      },
    ];

    try {
      for (const testCase of cases) {
        globalThis.fetch = (async () => testCase.response()) as typeof fetch;
        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat('What is the zoning trend?', {})) {
          chunks.push(chunk);
        }
        const combined = chunks.join('');
        assert.ok(combined.length > 0, `${testCase.name} must never yield zero chunks`);
        assert.ok(
          combined.includes(testCase.expectedSubstring),
          `${testCase.name} expected "${testCase.expectedSubstring}" in "${combined}"`,
        );
      }
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });

  it('stops streaming cleanly when AbortSignal is aborted mid-stream', async () => {
    const restoreUser = setMockUser('id-token-market');
    const prevFetch = globalThis.fetch;

    const controller = new AbortController();
    let emitSecondChunk!: () => void;
    const gate = new Promise<void>((resolve) => {
      emitSecondChunk = resolve;
    });

    globalThis.fetch = (async () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(streamController) {
          streamController.enqueue(encoder.encode('data: {"text":"First token "}\n\n'));
          await gate;
          try {
            streamController.enqueue(encoder.encode('data: {"text":"Second token"}\n\n'));
            streamController.close();
          } catch {
            // Stream already cancelled on abort
          }
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    try {
      const chunks: string[] = [];
      for await (const chunk of geminiService.streamMarketChat('Price trends?', {}, controller.signal)) {
        chunks.push(chunk);
        controller.abort();
        emitSecondChunk();
      }
      assert.deepEqual(chunks, ['First token ']);
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });
});

describe('siteAssemblyService.generateStatutoryFeasibility contract', () => {
  const asIs = calculateBlendedAsIsBulk(SAMPLE_PARCELS);
  const proposed = calculateScenarioBulk(600, 'GR4');
  const comparison = computeScenarioComparison(asIs, proposed);

  it('sends Bearer token + action insights + responseMimeType + responseSchema and parses live JSON with isOfflineFallback: false', async () => {
    const restoreUser = setMockUser('id-token-site-assembly');
    const prevFetch = globalThis.fetch;

    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: {
        responseMimeType?: string;
        responseSchema?: { type?: string };
      };
    } = {};

    const liveModelPayload = {
      overallFeasibilityScore: 89,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary: 'Live Gemini statutory feasibility review for Erf 1042.',
      recommendedMix: [{ category: 'Residential', percentage: 80, allocatedGlaSqm: 720 }],
      statutoryHurdles: [
        {
          title: 'Rezoning Application',
          severity: 'LOW',
          byLawReference: 'CoCT MPBL Item 42(a)',
          description: 'Standard rezoning motivation required.',
          mitigationStrategy: 'Pre-application consultation with CoCT.',
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Adequate municipal capacity.',
        electricalGridSupply: 'Substation capacity confirmed.',
        trafficAndAccessScore: 88,
      },
      estimatedTimelineMonths: 7,
    };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: JSON.stringify(liveModelPayload) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const report = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);

      assert.equal(capturedHeaders?.Authorization, 'Bearer id-token-site-assembly');
      assert.equal(capturedBody.action, 'insights');
      assert.equal(capturedBody.payload?.responseMimeType, 'application/json');
      assert.equal(capturedBody.payload?.responseSchema?.type, 'OBJECT');
      assert.equal(report.isOfflineFallback, false);
      assert.equal(report.overallFeasibilityScore, 89);
      assert.equal(report.summaryCommentary, liveModelPayload.summaryCommentary);
      assert.equal(report.estimatedTimelineMonths, 7);
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });

  it('returns deterministic fallback (isOfflineFallback: true) for guests, HTTP 401, missing key, and invalid JSON', async () => {
    const prevFetch = globalThis.fetch;

    // 1. Guest (no signed-in user) — should not even call fetch
    const restoreGuest = setMockUser(null);
    let fetchCalledForGuest = false;
    globalThis.fetch = (async () => {
      fetchCalledForGuest = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const guestReport = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);
      assert.equal(guestReport.isOfflineFallback, true);
      assert.equal(fetchCalledForGuest, false);
    } finally {
      restoreGuest();
    }

    // 2. Signed-in user encountering 401, missing-key fallback, and malformed JSON
    const restoreUser = setMockUser('id-token-site-assembly');
    try {
      const fallbackResponses = [
        () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } }),
        () => new Response(JSON.stringify({ text: null, fallback: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
        () => new Response(JSON.stringify({ text: 'not-valid-json{' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ];

      for (const makeResponse of fallbackResponses) {
        globalThis.fetch = (async () => makeResponse()) as typeof fetch;
        const report = await generateStatutoryFeasibility(SAMPLE_PARCELS, asIs, proposed, comparison);
        assert.equal(report.isOfflineFallback, true);
        assert.ok(typeof report.overallFeasibilityScore === 'number');
      }
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });
});

describe('firebaseAi proxy path contract', () => {
  it('generateContent attaches Bearer token and valid chat payload on proxy path', async () => {
    const restoreUser = setMockUser('id-token-firebase-ai');
    const prevFetch = globalThis.fetch;

    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: { message?: string; prompt?: string };
    } = {};

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: 'Cloud proxy reply' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const text = await firebaseAi.generateContent('Summarize parcel zoning', {
        provider: 'proxy',
        systemInstruction: 'Be concise.',
      });
      assert.equal(text, 'Cloud proxy reply');
      assert.equal(capturedHeaders?.Authorization, 'Bearer id-token-firebase-ai');
      assert.equal(capturedBody.action, 'chat');
      assert.equal(capturedBody.payload?.message, 'Summarize parcel zoning');
      assert.equal(capturedBody.payload?.prompt, 'Summarize parcel zoning');
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });

  it('streamContent attaches Bearer token, requests stream: true, flushes final SSE buffer, and handles JSON response', async () => {
    const restoreUser = setMockUser('id-token-firebase-ai');
    const prevFetch = globalThis.fetch;

    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: { message?: string; stream?: boolean };
    } = {};

    try {
      // 1. SSE stream with final chunk lacking trailing newline
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedHeaders = init?.headers as Record<string, string>;
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return createSseResponse([
          'data: {"text":"Chunk A "}\n\n',
          'data: {"text":"Chunk B"}',
        ]);
      }) as typeof fetch;

      const sseChunks: string[] = [];
      for await (const chunk of firebaseAi.streamContent('Stream parcel insight', { provider: 'proxy' })) {
        sseChunks.push(chunk);
      }

      assert.equal(capturedHeaders?.Authorization, 'Bearer id-token-firebase-ai');
      assert.equal(capturedBody.action, 'chat');
      assert.equal(capturedBody.payload?.message, 'Stream parcel insight');
      assert.equal(capturedBody.payload?.stream, true);
      assert.deepEqual(sseChunks, ['Chunk A ', 'Chunk B']);

      // 2. Single-object JSON response fallback
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ text: 'Single JSON text' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const jsonChunks: string[] = [];
      for await (const chunk of firebaseAi.streamContent('Stream parcel insight', { provider: 'proxy' })) {
        jsonChunks.push(chunk);
      }
      assert.deepEqual(jsonChunks, ['Single JSON text']);
    } finally {
      globalThis.fetch = prevFetch;
      restoreUser();
    }
  });
});
