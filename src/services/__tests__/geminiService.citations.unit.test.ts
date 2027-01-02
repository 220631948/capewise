/**
 * ============================================================
 * FILE: src/services/__tests__/geminiService.citations.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that `geminiService.generateText()` and
 *   `geminiService.generateTextWithCitations()` forward scrubbed
 *   `ragContext` to `POST /api/gemini`, surface `groundingCitations`
 *   intact to callers, preserve legacy `Promise<string | null>`
 *   backwards compatibility, and degrade cleanly on 401/429 errors.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  geminiService,
  sanitizeGroundingCitations,
  type GroundingCitation,
} from '@/services/geminiService';
import { auth } from '@/lib/firebase';

describe('geminiService groundingCitations plumbing', () => {
  it('sanitizeGroundingCitations keeps valid bylaw/workspace citations and strips invalid or PII fields', () => {
    const cleaned = sanitizeGroundingCitations([
      {
        type: 'bylaw',
        id: 'MPBL-2015-S99-1',
        source: 'MPBL 2015 Section 99(1)',
        title: 'Minimum Threshold Requirements for Decision-Making',
        ownerName: 'SECRET OWNER',
      },
      {
        type: 'workspace',
        id: 'note-1',
        source: 'workspace:property_note:erf-1042',
        title: 'Pre-application consultation',
      },
      { type: 'unknown', id: 'bad-1', source: 'bad', title: 'Bad' },
      { type: 'bylaw', id: '', source: 'missing-id', title: 'Missing' },
      null,
    ]);

    assert.deepEqual(cleaned, [
      {
        type: 'bylaw',
        id: 'MPBL-2015-S99-1',
        source: 'MPBL 2015 Section 99(1)',
        title: 'Minimum Threshold Requirements for Decision-Making',
      },
      {
        type: 'workspace',
        id: 'note-1',
        source: 'workspace:property_note:erf-1042',
        title: 'Pre-application consultation',
      },
    ]);
  });

  it('generateText preserves string return type while forwarding groundingCitations to onGroundingCitations', async () => {
    const origFetch = globalThis.fetch;
    const origCurrentUser = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-id-token' }),
    });

    let capturedBody: Record<string, any> | null = null;
    const expectedCitations: GroundingCitation[] = [
      {
        type: 'bylaw',
        id: 'MPBL-2015-S99-1',
        source: 'MPBL 2015 Section 99(1)',
        title: 'Minimum Threshold Requirements for Decision-Making',
      },
      {
        type: 'workspace',
        id: 'note-42',
        source: 'workspace:property_note:erf-1042',
        title: 'Setback consultation note',
      },
    ];

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          text: 'Grounded zoning synthesis citing MPBL 2015 Section 99(1).',
          groundingCitations: expectedCitations,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      // Legacy caller without onGroundingCitations still gets plain string
      const legacyText = await geminiService.generateText('Explain SR1 bulk rules');
      assert.equal(legacyText, 'Grounded zoning synthesis citing MPBL 2015 Section 99(1).');

      // Caller with ragContext + onGroundingCitations receives sanitized citations and scrubbed ragContext
      let receivedCitations: GroundingCitation[] = [];
      const textWithCb = await geminiService.generateText('Explain SR1 bulk rules', undefined, undefined, {
        ragContext: {
          enabled: true,
          erfNumber: '1042',
          currentZoning: 'SR1',
          zoningCodes: ['SR1'],
        },
        onGroundingCitations: (citations) => {
          receivedCitations = citations;
        },
      });

      assert.equal(textWithCb, 'Grounded zoning synthesis citing MPBL 2015 Section 99(1).');
      assert.deepEqual(receivedCitations, expectedCitations);
      assert.equal(capturedBody?.payload?.ragContext?.erfNumber, '1042');
      assert.deepEqual(capturedBody?.payload?.ragContext?.zoningCodes, ['SR1']);

      // generateTextWithCitations returns both text and groundingCitations
      const fullResult = await geminiService.generateTextWithCitations(
        'Explain SR1 bulk rules',
        undefined,
        undefined,
        {
          ragContext: {
            enabled: true,
            erfNumber: '1042',
            zoningCodes: ['SR1'],
          },
        }
      );
      assert.deepEqual(fullResult, {
        text: 'Grounded zoning synthesis citing MPBL 2015 Section 99(1).',
        groundingCitations: expectedCitations,
      });
    } finally {
      globalThis.fetch = origFetch;
      if (origCurrentUser) {
        Object.defineProperty(auth, 'currentUser', origCurrentUser);
      }
    }
  });

  it('generateTextWithCitations returns null cleanly on HTTP 401 and 429', async () => {
    const origFetch = globalThis.fetch;
    const origCurrentUser = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-id-token' }),
    });

    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      let status401: number | undefined;
      const res401 = await geminiService.generateTextWithCitations('Test', undefined, undefined, {
        onErrorStatus: (_reason, code) => {
          status401 = code;
        },
      });
      assert.equal(res401, null);
      assert.equal(status401, 401);

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ isQuotaExceeded: true, error: 'Rate limit' }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      let reason429: string | undefined;
      const res429 = await geminiService.generateTextWithCitations('Test', undefined, undefined, {
        onErrorStatus: (reason) => {
          reason429 = reason;
        },
      });
      assert.equal(res429, null);
      assert.equal(reason429, 'quota');
    } finally {
      globalThis.fetch = origFetch;
      if (origCurrentUser) {
        Object.defineProperty(auth, 'currentUser', origCurrentUser);
      }
    }
  });

  it('streamMarketChat sends scrubbed ragContext to POST /api/gemini and delivers sanitized groundingCitations', async () => {
    const origFetch = globalThis.fetch;
    const origCurrentUser = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-id-token' }),
    });

    let capturedBody: {
      action?: string;
      payload?: { ragContext?: Record<string, unknown> };
    } | null = null;
    let receivedCitations: GroundingCitation[] = [];

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          text: 'GR4 zoning allows multi-unit residential development.',
          groundingCitations: [
            {
              type: 'bylaw',
              id: 'DMS-GR4-S40',
              source: 'CoCT DMS Item 40',
              title: 'General Residential Subzoning GR4',
              ownerName: 'LEAKED OWNER PII',
            },
            {
              type: 'workspace',
              id: 'note-88',
              source: 'workspace:property_note:erf-1001',
              title: 'Density assessment note',
            },
            { type: 'invalid', id: 'bad', source: 'bad', title: 'Bad' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const chunks: string[] = [];
      for await (const chunk of geminiService.streamMarketChat(
        'Does GR4 allow denser residential?',
        { parcelCount: 2, center: [18.39, -33.91] },
        undefined,
        {
          ragContext: {
            enabled: true,
            query: 'Does GR4 allow denser residential?',
            zoningCodes: ['GR4'],
            suburb: 'Sea Point',
            center: [18.39, -33.91],
            // Inject PII keys to verify scrubParcelData strips them before fetch
            ...({ ownerName: 'SECRET OWNER', idNumber: '8001015009081' } as Record<string, unknown>),
          },
          onGroundingCitations: (citations) => {
            receivedCitations = citations;
          },
        }
      )) {
        chunks.push(chunk);
      }

      assert.equal(chunks.join(''), 'GR4 zoning allows multi-unit residential development.');
      assert.equal(capturedBody?.action, 'chat');
      assert.deepEqual(capturedBody?.payload?.ragContext?.zoningCodes, ['GR4']);
      assert.equal(capturedBody?.payload?.ragContext?.suburb, 'Sea Point');
      assert.deepEqual(capturedBody?.payload?.ragContext?.center, [18.39, -33.91]);
      assert.equal(capturedBody?.payload?.ragContext?.ownerName, undefined);
      assert.equal(capturedBody?.payload?.ragContext?.idNumber, undefined);
      assert.deepEqual(receivedCitations, [
        {
          type: 'bylaw',
          id: 'DMS-GR4-S40',
          source: 'CoCT DMS Item 40',
          title: 'General Residential Subzoning GR4',
        },
        {
          type: 'workspace',
          id: 'note-88',
          source: 'workspace:property_note:erf-1001',
          title: 'Density assessment note',
        },
      ]);
    } finally {
      globalThis.fetch = origFetch;
      if (origCurrentUser) {
        Object.defineProperty(auth, 'currentUser', origCurrentUser);
      }
    }
  });

  it('streamMarketChat falls back to local market chat on HTTP 500 and HTTP 502 without fallback flag', async () => {
    const origFetch = globalThis.fetch;
    const origCurrentUser = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-id-token' }),
    });

    try {
      for (const scenario of [
        { status: 500, body: JSON.stringify({ error: 'Internal proxy error' }), contentType: 'application/json' },
        { status: 502, body: JSON.stringify({ error: 'Bad gateway from Gemini' }), contentType: 'application/json' },
        { status: 502, body: '<html>Bad Gateway</html>', contentType: 'text/html' },
      ]) {
        globalThis.fetch = (async () =>
          new Response(scenario.body, {
            status: scenario.status,
            headers: { 'content-type': scenario.contentType },
          })) as typeof fetch;

        const chunks: string[] = [];
        for await (const chunk of geminiService.streamMarketChat(
          'What is the dominant zoning?',
          {
            parcelCount: 1,
            topZoningCategories: [{ name: 'GR4', count: 1 }],
            features: [{ PRTY_NMBR: '1001', OFC_SBRB_NAME: 'Sea Point', ZONING: 'GR4' }],
          }
        )) {
          chunks.push(chunk);
        }

        const reply = chunks.join('');
        assert.ok(reply.length > 0, `HTTP ${scenario.status} must not leave an empty chat bubble`);
        assert.ok(
          reply.includes('GR4') && reply.includes('Sea Point'),
          `HTTP ${scenario.status} should degrade cleanly to local market chat fallback (got: ${reply})`
        );
      }
    } finally {
      globalThis.fetch = origFetch;
      if (origCurrentUser) {
        Object.defineProperty(auth, 'currentUser', origCurrentUser);
      }
    }
  });

  it('streamParcelInsights sends scrubbed ragContext, delivers sanitized groundingCitations, and triggers onFallback on 500', async () => {
    const origFetch = globalThis.fetch;
    const origCurrentUser = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-id-token' }),
    });

    let capturedBody: {
      action?: string;
      payload?: { ragContext?: Record<string, unknown> };
    } | null = null;
    let receivedCitations: GroundingCitation[] = [];
    let fallbackCount = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          text: '### Grounded Synthesis\nComplies with SR1 building lines.',
          groundingCitations: [
            {
              type: 'bylaw',
              id: 'DMS-SR1-S22',
              source: 'CoCT DMS Item 22',
              title: 'Single Residential Zoning 1',
              owner: 'PRIVATE OWNER',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const chunks: string[] = [];
      for await (const chunk of geminiService.streamParcelInsights(
        { id: 'erf-404', erfNumber: '404', suburb: 'Claremont', zoning: 'SR1' },
        undefined,
        {
          ragContext: {
            enabled: true,
            erfNumber: '404',
            suburb: 'Claremont',
            currentZoning: 'SR1',
            zoningCodes: ['SR1'],
            center: [18.46, -33.98],
            ...({ owner: 'PRIVATE OWNER', titleDeedNumber: 'T999/2020' } as Record<string, unknown>),
          },
          onGroundingCitations: (citations) => {
            receivedCitations = citations;
          },
          onFallback: () => {
            fallbackCount += 1;
          },
        }
      )) {
        chunks.push(chunk);
      }

      assert.equal(chunks.join(''), '### Grounded Synthesis\nComplies with SR1 building lines.');
      assert.equal(capturedBody?.action, 'insights');
      assert.equal(capturedBody?.payload?.ragContext?.erfNumber, '404');
      assert.equal(capturedBody?.payload?.ragContext?.suburb, 'Claremont');
      assert.deepEqual(capturedBody?.payload?.ragContext?.zoningCodes, ['SR1']);
      assert.equal(capturedBody?.payload?.ragContext?.owner, undefined);
      assert.equal(capturedBody?.payload?.ragContext?.titleDeedNumber, undefined);
      assert.deepEqual(receivedCitations, [
        {
          type: 'bylaw',
          id: 'DMS-SR1-S22',
          source: 'CoCT DMS Item 22',
          title: 'Single Residential Zoning 1',
        },
      ]);
      assert.equal(fallbackCount, 0);

      // HTTP 500 triggers local fallback and invokes onFallback
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      const fallbackChunks: string[] = [];
      for await (const chunk of geminiService.streamParcelInsights(
        { id: 'erf-404', erfNumber: '404', suburb: 'Claremont', zoning: 'SR1' },
        undefined,
        {
          onFallback: () => {
            fallbackCount += 1;
          },
        }
      )) {
        fallbackChunks.push(chunk);
      }
      assert.equal(fallbackCount, 1);
      assert.ok(fallbackChunks.join('').includes('local deterministic spatial engine'));
    } finally {
      globalThis.fetch = origFetch;
      if (origCurrentUser) {
        Object.defineProperty(auth, 'currentUser', origCurrentUser);
      }
    }
  });
});
