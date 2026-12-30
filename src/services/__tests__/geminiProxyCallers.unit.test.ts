/**
 * ============================================================
 * FILE: src/services/__tests__/geminiProxyCallers.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that all three client callers of POST /api/gemini
 *   (geminiService.streamMarketChat, siteAssemblyService.generateStatutoryFeasibility,
 *   and firebaseAi proxy paths) conform to the stateless JSON proxy contract.
 *
 * RESPONSIBILITIES:
 *   - Verify streamMarketChat attaches Bearer token, sends payload.message <= 4000 chars,
 *     scrubs PII from viewportStats/features before serializing, caps payload.prompt <= 8000 chars,
 *     yields live text, and falls back to streamLocalMarketChat on 400/401/503/fallback.
 *   - Verify generateStatutoryFeasibility attaches Bearer token, sends action 'insights' with
 *     responseMimeType/responseSchema, parses JSON.parse(data.text) with isOfflineFallback: false,
 *     and returns createFallbackReport() for guests, 401, fallback, or invalid JSON.
 *   - Verify firebaseAi.generateContent and firebaseAi.streamContent on the proxy path attach
 *     Bearer token, send action 'insights', and return/yield data.text from stateless JSON.
 *
 * ARCHITECTURE ROLE:
 *   Client contract regression suite executed via node:test / tsx --test.
 *
 * KEY ELEMENTS:
 *   - withMockAuthUser helper for stubbing auth.currentUser cleanly
 *   - streamMarketChat, generateStatutoryFeasibility, firebaseAi proxy suites
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/firebase (auth)
 *   - @/services/geminiService
 *   - @/services/siteAssemblyService
 *   - @/lib/firebaseAi
 *
 * DATA FLOW:
 *   Input: Mocked Firebase user tokens, parcel/viewport payloads, and fetch responses.
 *   Output: Assertions on HTTP headers, request JSON bodies, PII stripping, and outputs.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation verifying aligned stateless JSON /api/gemini callers.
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
import type { AssembledParcel } from '@/types/siteAssembly';

async function withMockAuthUser(
  token: string | null,
  fn: () => Promise<void>,
): Promise<void> {
  const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const mockUser = token
    ? { getIdToken: async () => token }
    : null;
  Object.defineProperty(auth, 'currentUser', {
    value: mockUser,
    configurable: true,
    writable: true,
  });
  try {
    await fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(auth, 'currentUser', prevDescriptor);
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

describe('geminiService.streamMarketChat proxy contract', () => {
  it('sends Bearer token, bounded message, scrubbed prompt <= 8000 chars, and yields live reply', async () => {
    const prevFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: any = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: 'Live Gemini market analysis for Claremont.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockAuthUser('signed-in-test-token', async () => {
        const largeFeatures = Array.from({ length: 50 }, (_, idx) => ({
          erfNumber: String(1000 + idx),
          suburb: 'Claremont',
          zoning: 'GR4',
          owner: 'Secret Owner Name',
          ownerName: 'Jane Doe',
          ownerType: 'INDIVIDUAL',
          ownershipCategory: 'Private',
          idNumber: '8501015024088',
          notes: 'x'.repeat(250),
          properties: {
            erfNumber: String(1000 + idx),
            owner: 'Nested Secret Owner',
            ownerName: 'Nested Jane',
            idNumber: '9001015024088',
          },
        }));

        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat(
          '   What is the zoning trend?   ',
          {
            suburb: 'Claremont',
            owner: 'Top Level Owner',
            features: largeFeatures,
          },
        )) {
          chunks.push(chunk);
        }

        assert.equal(capturedUrl, '/api/gemini');
        assert.equal(capturedHeaders['Authorization'], 'Bearer signed-in-test-token');
        assert.equal(capturedBody.action, 'chat');
        assert.equal(capturedBody.payload.message, 'What is the zoning trend?');
        assert.ok(capturedBody.payload.message.length <= 4000);
        assert.equal(typeof capturedBody.payload.prompt, 'string');
        assert.ok(
          capturedBody.payload.prompt.length <= 8000,
          `Expected prompt <= 8000 chars, got ${capturedBody.payload.prompt.length}`,
        );
        assert.ok(
          capturedBody.payload.prompt.includes('User Question: What is the zoning trend?'),
          'User question must be preserved in bounded prompt',
        );

        // No raw PII keys may appear in the serialized prompt
        for (const forbiddenKey of ['"owner"', '"ownerName"', '"ownerType"', '"ownershipCategory"', '"idNumber"']) {
          assert.ok(
            !capturedBody.payload.prompt.includes(forbiddenKey),
            `Serialized Market Chat prompt must not contain PII key ${forbiddenKey}`,
          );
        }
        assert.ok(!capturedBody.payload.prompt.includes('Secret Owner Name'));
        assert.ok(!capturedBody.payload.prompt.includes('8501015024088'));

        assert.equal(chunks.join(''), 'Live Gemini market analysis for Claremont.');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('falls back to streamLocalMarketChat on HTTP 400, 401, 503, and { fallback: true, text: null }, and warns on 429', async () => {
    const prevFetch = globalThis.fetch;

    try {
      await withMockAuthUser('signed-in-test-token', async () => {
        for (const status of [400, 401, 503]) {
          globalThis.fetch = (async () =>
            new Response(JSON.stringify({ error: `HTTP ${status}` }), {
              status,
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch;

          const chunks: string[] = [];
          for await (const chunk of geminiService.streamMarketChat('What is the zoning?', { features: [] })) {
            chunks.push(chunk);
          }
          assert.ok(
            chunks.join('').includes('Local Market Analysis'),
            `HTTP ${status} must fall back to local market chat engine`,
          );
        }

        // Server missing-key fallback envelope { fallback: true, text: null }
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ fallback: true, text: null, warning: 'No key' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;

        const fallbackChunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat('What is the price?', { features: [] })) {
          fallbackChunks.push(chunk);
        }
        assert.ok(
          fallbackChunks.join('').includes('Local Market Analysis'),
          '{ fallback: true, text: null } must fall back to local market chat engine',
        );

        // HTTP 429 yields quota warning rather than local fallback
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ error: 'Quota exceeded' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;

        const quotaChunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat('What is the price?', { features: [] })) {
          quotaChunks.push(chunk);
        }
        assert.ok(
          quotaChunks.join('').includes('AI Quota Exceeded'),
          'HTTP 429 must yield quota exceeded warning',
        );
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

describe('siteAssemblyService.generateStatutoryFeasibility proxy contract', () => {
  const asIs = calculateBlendedAsIsBulk(sampleParcels);
  const proposed = calculateScenarioBulk(600, 'MU2');
  const comparison = computeScenarioComparison(asIs, proposed);

  it('sends Bearer token, action insights, responseMimeType, responseSchema and parses live JSON report', async () => {
    const prevFetch = globalThis.fetch;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: any = null;

    const liveJson = {
      overallFeasibilityScore: 89,
      recommendationRating: 'HIGHLY_FEASIBLE',
      summaryCommentary: 'Live Gemini statutory feasibility assessment for Erf 1001.',
      recommendedMix: [
        { category: 'Residential', percentage: 70, allocatedGlaSqm: 1680 },
        { category: 'Retail', percentage: 30, allocatedGlaSqm: 720 },
      ],
      statutoryHurdles: [
        {
          title: 'Rezoning Application',
          severity: 'LOW',
          byLawReference: 'CoCT MPBL Item 42(a)',
          description: 'Standard rezoning from SR1 to MU2.',
          mitigationStrategy: 'Submit motivation report.',
        },
      ],
      infrastructureImpact: {
        waterSewerCapacity: 'Adequate',
        electricalGridSupply: 'Adequate',
        trafficAndAccessScore: 88,
      },
      estimatedTimelineMonths: 8,
    };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ text: JSON.stringify(liveJson) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockAuthUser('signed-in-test-token', async () => {
        const report = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(capturedHeaders['Authorization'], 'Bearer signed-in-test-token');
        assert.equal(capturedBody.action, 'insights');
        assert.equal(capturedBody.payload.responseMimeType, 'application/json');
        assert.equal(capturedBody.payload.responseSchema?.type, 'OBJECT');
        assert.equal(report.isOfflineFallback, false);
        assert.equal(report.overallFeasibilityScore, 89);
        assert.equal(report.summaryCommentary, liveJson.summaryCommentary);
        assert.equal(report.estimatedTimelineMonths, 8);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('degrades to createFallbackReport() for guests, HTTP 401, missing key fallback, and invalid JSON', async () => {
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }) as typeof fetch;

    try {
      // Guest user (no token) returns fallback immediately without calling fetch
      await withMockAuthUser(null, async () => {
        const guestReport = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(guestReport.isOfflineFallback, true);
        assert.equal(fetchCalls, 0);
      });

      // Signed-in user with HTTP 401 returns fallback
      await withMockAuthUser('signed-in-test-token', async () => {
        const unauthorizedReport = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(unauthorizedReport.isOfflineFallback, true);
        assert.equal(fetchCalls, 1);

        // Missing server key { fallback: true, text: null } returns fallback
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ fallback: true, text: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;
        const missingKeyReport = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(missingKeyReport.isOfflineFallback, true);

        // Invalid JSON in data.text returns fallback
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ text: 'not valid json {' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch;
        const invalidJsonReport = await generateStatutoryFeasibility(sampleParcels, asIs, proposed, comparison);
        assert.equal(invalidJsonReport.isOfflineFallback, true);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});

describe('firebaseAi proxy contract', () => {
  it('generateContent and streamContent attach Bearer token, send action insights, and yield stateless JSON text', async () => {
    const prevFetch = globalThis.fetch;
    const calls: Array<{ headers: Record<string, string>; body: any }> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')),
      });
      return new Response(JSON.stringify({ text: 'Stateless JSON proxy response' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withMockAuthUser('signed-in-test-token', async () => {
        const text = await firebaseAi.generateContent('Summarize Erf 1001', {
          provider: 'proxy',
          systemInstruction: 'Be factual.',
        });
        assert.equal(text, 'Stateless JSON proxy response');

        const streamed: string[] = [];
        for await (const chunk of firebaseAi.streamContent('Stream Erf 1001', {
          provider: 'proxy',
          systemInstruction: 'Be factual.',
        })) {
          streamed.push(chunk);
        }
        assert.deepEqual(streamed, ['Stateless JSON proxy response']);
      });

      assert.equal(calls.length, 2);
      for (const call of calls) {
        assert.equal(call.headers['Authorization'], 'Bearer signed-in-test-token');
        assert.equal(call.body.action, 'insights');
        assert.equal(call.body.payload.systemInstruction, 'Be factual.');
      }
      assert.equal(calls[0].body.payload.prompt, 'Summarize Erf 1001');
      assert.equal(calls[1].body.payload.prompt, 'Stream Erf 1001');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
