/**
 * ============================================================
 * FILE: src/services/__tests__/geminiProxyContract.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that Market Chat (geminiService.streamMarketChat),
 *   Site Assembly (siteAssemblyService.generateStatutoryFeasibility), and
 *   firebaseAi (generateContent / streamContent proxy paths) conform to the
 *   stateless JSON POST /api/gemini contract.
 *
 * RESPONSIBILITIES:
 *   - Verify streamMarketChat sends Bearer auth, bounded payload.message
 *     (<= 4000 chars), scrubbed & bounded payload.prompt (<= 8000 chars),
 *     and degrades non-200 (except 429) or fallback responses to local chat.
 *   - Verify generateStatutoryFeasibility sends Bearer auth, action 'insights',
 *     responseMimeType 'application/json', responseSchema, parses JSON.parse(data.text),
 *     and returns createFallbackReport() for guests, 401, missing key, or bad JSON.
 *   - Verify firebaseAi.generateContent and firebaseAi.streamContent send
 *     Bearer auth, valid action 'insights', and parse single JSON { text }.
 *
 * ARCHITECTURE ROLE:
 *   Client-side contract test suite executed via `tsx --test` and auto-discovered
 *   by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - withMockedAuthUser helper for toggling auth.currentUser in Node tests
 *   - Market Chat contract & PII scrubbing tests
 *   - Site Assembly structured JSON & fallback tests
 *   - firebaseAi proxy generateContent & streamContent tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/firebase, @/services/geminiService, @/services/siteAssemblyService, @/lib/firebaseAi
 *
 * DATA FLOW:
 *   Input: Mocked Firebase auth user and globalThis.fetch responses
 *   Output: Assertions on request headers, JSON payloads, PII stripping, and outputs
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to pin stateless JSON /api/gemini contract across all callers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auth } from '@/lib/firebase';
import { geminiService } from '@/services/geminiService';
import {
  generateStatutoryFeasibility,
  calculateBlendedAsIsBulk,
  calculateScenarioBulk,
  computeScenarioComparison,
} from '@/services/siteAssemblyService';
import { firebaseAi } from '@/lib/firebaseAi';
import type { AssembledParcel } from '@/types/siteAssembly';

async function withMockedAuthUser<T>(
  user: { getIdToken: () => Promise<string> } | null,
  fn: () => Promise<T>,
): Promise<T> {
  const originalDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  Object.defineProperty(auth, 'currentUser', {
    value: user,
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(auth, 'currentUser', originalDescriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
  }
}

const sampleParcels: AssembledParcel[] = [
  {
    id: 'p1',
    erfNumber: '1001',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 2500000,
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

describe('geminiService.streamMarketChat stateless JSON contract', () => {
  it('sends Bearer token, bounded payload.message, scrubbed and bounded payload.prompt, and yields live text', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: { message?: string; prompt?: string };
    } = {};

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: 'Live Gemini market analysis for Claremont.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockedAuthUser({ getIdToken: async () => 'test-id-token' }, async () => {
        const longQuery = `  ${'q'.repeat(4500)}  `;
        const bigStats = {
          suburb: 'Claremont',
          owner: 'Top Level Owner',
          ownerName: 'Jane Doe',
          idNumber: '8001015009087',
          features: Array.from({ length: 50 }, (_, idx) => ({
            erfNumber: `ERF-${idx}`,
            suburb: 'Claremont',
            owner: `Owner ${idx}`,
            ownerName: `Owner Name ${idx}`,
            ownerType: 'INDIVIDUAL',
            ownershipCategory: 'Private',
            idNumber: `90010150090${idx}`,
            notes: 'x'.repeat(220),
            properties: {
              erfNumber: `ERF-${idx}`,
              owner: `Nested Owner ${idx}`,
              ownerName: `Nested Name ${idx}`,
              ownerType: 'TRUST',
              ownershipCategory: 'Sectional',
              idNumber: `85010150090${idx}`,
            },
          })),
        };

        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat(longQuery, bigStats)) {
          chunks.push(chunk);
        }

        assert.equal(chunks.join(''), 'Live Gemini market analysis for Claremont.');
        assert.equal(capturedHeaders?.Authorization, 'Bearer test-id-token');
        assert.equal(capturedBody.action, 'chat');
        assert.equal(typeof capturedBody.payload?.message, 'string');
        assert.equal(capturedBody.payload?.message?.length, 4000);
        assert.equal(typeof capturedBody.payload?.prompt, 'string');
        assert.ok(
          (capturedBody.payload?.prompt?.length ?? Infinity) <= 8000,
          `Expected prompt length <= 8000, got ${capturedBody.payload?.prompt?.length}`,
        );
        for (const piiKey of ['owner', 'ownerName', 'ownerType', 'ownershipCategory', 'idNumber']) {
          assert.ok(
            !capturedBody.payload?.prompt?.includes(`"${piiKey}"`),
            `PII key "${piiKey}" must not appear in serialized Market Chat prompt`,
          );
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('falls back to streamLocalMarketChat on HTTP 400, 401, 503, or { fallback: true, text: null }, and yields quota notice on 429', async () => {
    const prevFetch = globalThis.fetch;
    const origLocal = geminiService.streamLocalMarketChat;
    geminiService.streamLocalMarketChat = async function* (q: string) {
      yield `LOCAL_FALLBACK:${q}`;
    };

    try {
      await withMockedAuthUser({ getIdToken: async () => 'test-id-token' }, async () => {
        for (const scenario of [
          { status: 400, body: { error: 'Message required as string <= 4000 chars.' } },
          { status: 401, body: { error: 'Invalid or expired ID token.' } },
          { status: 503, body: { error: 'Service unavailable' } },
          { status: 200, body: { fallback: true, text: null, warning: 'No key' } },
        ]) {
          globalThis.fetch = (async () =>
            new Response(JSON.stringify(scenario.body), {
              status: scenario.status,
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch;

          const chunks: string[] = [];
          for await (const chunk of geminiService.streamMarketChat('price trends', {})) {
            chunks.push(chunk);
          }
          assert.equal(
            chunks.join(''),
            'LOCAL_FALLBACK:price trends',
            `Expected local fallback for status ${scenario.status}`,
          );
        }

        // HTTP 429 must yield quota warning rather than local fallback
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ error: 'Quota exceeded' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;

        const quotaChunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat('price trends', {})) {
          quotaChunks.push(chunk);
        }
        assert.ok(quotaChunks.join('').includes('AI Quota Exceeded'));
      });
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamLocalMarketChat = origLocal;
    }
  });
});

describe('siteAssemblyService.generateStatutoryFeasibility stateless JSON contract', () => {
  const asIs = calculateBlendedAsIsBulk(sampleParcels);
  const proposed = calculateScenarioBulk(500, 'GR4');
  const comparison = computeScenarioComparison(asIs, proposed);

  it('sends Bearer auth, action insights, responseMimeType, responseSchema, and parses JSON.parse(data.text)', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> | undefined;
    let capturedBody: {
      action?: string;
      payload?: {
        responseMimeType?: string;
        responseSchema?: { type?: string };
      };
    } = {};

    const liveReport = {
      overallFeasibilityScore: 91,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary: 'Live Gemini statutory feasibility review.',
      recommendedMix: [{ category: 'Residential', percentage: 100, allocatedGlaSqm: 750 }],
      statutoryHurdles: [],
      infrastructureImpact: {
        waterSewerCapacity: 'Verified municipal mains',
        electricalGridSupply: 'Substation capacity confirmed',
        trafficAndAccessScore: 88,
      },
      estimatedTimelineMonths: 7,
    };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: JSON.stringify(liveReport) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockedAuthUser({ getIdToken: async () => 'planner-token' }, async () => {
        const result = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(result.isOfflineFallback, false);
        assert.equal(result.overallFeasibilityScore, 91);
        assert.equal(result.summaryCommentary, 'Live Gemini statutory feasibility review.');
        assert.equal(capturedHeaders?.Authorization, 'Bearer planner-token');
        assert.equal(capturedBody.action, 'insights');
        assert.equal(capturedBody.payload?.responseMimeType, 'application/json');
        assert.equal(capturedBody.payload?.responseSchema?.type, 'OBJECT');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('returns fallback report for guests, HTTP 401, missing key, or invalid JSON', async () => {
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    try {
      // Guest -> no fetch call, immediate fallback
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        throw new Error('Should not call fetch for guests');
      }) as typeof fetch;

      await withMockedAuthUser(null, async () => {
        const guestReport = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(guestReport.isOfflineFallback, true);
        assert.equal(fetchCalls, 0);
      });

      // Signed-in error/fallback responses
      await withMockedAuthUser({ getIdToken: async () => 'planner-token' }, async () => {
        for (const scenario of [
          { status: 401, body: { error: 'Unauthorized' } },
          { status: 200, body: { text: null, fallback: true, warning: 'No key' } },
          { status: 200, body: { text: 'not-valid-json{' } },
          { status: 200, body: { text: JSON.stringify({ summaryCommentary: 'missing score' }) } },
        ]) {
          globalThis.fetch = (async () =>
            new Response(JSON.stringify(scenario.body), {
              status: scenario.status,
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch;

          const report = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
          assert.equal(report.isOfflineFallback, true);
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

describe('firebaseAi proxy contract', () => {
  it('attaches Bearer token, sends action insights, and returns/yields data.text from single JSON response', async () => {
    const prevFetch = globalThis.fetch;
    const capturedRequests: Array<{
      headers: Record<string, string>;
      body: { action?: string; payload?: { prompt?: string } };
    }> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequests.push({
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      // Single-line JSON with NO trailing newline (previously dropped by SSE line parser)
      return new Response(JSON.stringify({ text: 'Single JSON proxy reply' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockedAuthUser({ getIdToken: async () => 'firebase-ai-token' }, async () => {
        const text = await firebaseAi.generateContent('Explain GR4 bulk rules', {
          provider: 'proxy',
          systemInstruction: 'Be concise.',
        });
        assert.equal(text, 'Single JSON proxy reply');

        const streamed: string[] = [];
        for await (const chunk of firebaseAi.streamContent('Explain MU2 height limits', {
          provider: 'proxy',
          systemInstruction: 'Be concise.',
        })) {
          streamed.push(chunk);
        }
        assert.deepEqual(streamed, ['Single JSON proxy reply']);

        assert.equal(capturedRequests.length, 2);
        for (const req of capturedRequests) {
          assert.equal(req.headers.Authorization, 'Bearer firebase-ai-token');
          assert.equal(req.body.action, 'insights');
          assert.equal(typeof req.body.payload?.prompt, 'string');
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
