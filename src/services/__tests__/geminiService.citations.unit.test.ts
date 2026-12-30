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
});
