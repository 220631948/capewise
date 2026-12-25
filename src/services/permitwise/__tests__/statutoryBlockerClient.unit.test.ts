/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/statutoryBlockerClient.unit.test.ts
 * PURPOSE:
 *   Unit tests for statutoryBlockerClient — SG26 extraction, partial spatial
 *   context forwarding, Bearer token authentication, HTTP status mapping, and
 *   fail-closed never-CLEAR guardrails.
 *
 * RESPONSIBILITIES:
 *   - Verify extractBlockerSg26 extracts and validates 18-26 char SG26 codes
 *   - Verify buildBlockerSpatialContext leaves unattested layers undefined
 *   - Verify fetchStatutoryBlockers attaches Authorization: Bearer <token>
 *   - Verify missing SG26, unauthenticated, offline, 401, 403, 500, and 200 outcomes
 *
 * ARCHITECTURE ROLE:
 *   Focused node:test suite using injected fetchImpl/getToken without network calls.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ErfRecord } from '@/types/spatial';
import {
  buildBlockerSpatialContext,
  extractBlockerSg26,
  fetchStatutoryBlockers,
} from '../statutoryBlockerClient';
import { StatutoryHardBlockerService } from '../StatutoryHardBlockerService';

describe('statutoryBlockerClient', () => {
  test('extractBlockerSg26 extracts and normalizes valid SG26 keys and rejects invalid IDs', () => {
    const withSg26Prop = {
      id: 'cct-123',
      erfNumber: '1029',
      properties: { sg26Code: 'c01600070000102900000' },
    } as unknown as ErfRecord;
    assert.strictEqual(extractBlockerSg26(withSg26Prop), 'C01600070000102900000');

    const withId = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
    } as unknown as ErfRecord;
    assert.strictEqual(extractBlockerSg26(withId), 'C01600070000102900000');

    const invalid = {
      id: 'cct-123',
      erfNumber: '1029',
      properties: {},
    } as unknown as ErfRecord;
    assert.strictEqual(extractBlockerSg26(invalid), null);
  });

  test('buildBlockerSpatialContext preserves undefined for unattested layers and computes NHRA section 34 age', () => {
    const partialFeature = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      properties: {},
    } as unknown as ErfRecord;

    const ctx = buildBlockerSpatialContext(partialFeature, 1950);
    assert.strictEqual(ctx.isHeritageProtected, undefined);
    assert.strictEqual(ctx.isFloodLineHazard, undefined);
    assert.strictEqual(ctx.isCoastalHazardZone, undefined);
    assert.strictEqual(ctx.evidenceProvenance, undefined);
    assert.strictEqual(ctx.isStructureAge60Plus, true);
    assert.ok((ctx.structureAgeYears ?? 0) >= 60);

    // Passing this context into StatutoryHardBlockerService must remain fail-closed
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', ctx);
    assert.strictEqual(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  test('fetchStatutoryBlockers fails closed on missing SG26 or missing token without calling fetch', async () => {
    let called = false;
    const spyFetch = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const missing = await fetchStatutoryBlockers(
      null,
      {},
      { fetchImpl: spyFetch, getToken: async () => 'tok' }
    );
    assert.strictEqual(missing.kind, 'missing_sg26');
    assert.strictEqual(called, false);

    const noToken = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      { fetchImpl: spyFetch, getToken: async () => null, isOnline: () => true }
    );
    assert.strictEqual(noToken.kind, 'unauthorized');
    assert.strictEqual(called, false);
  });

  test('fetchStatutoryBlockers sends Bearer token via POST and maps 200/401/403/500/offline', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});
    const okFetch = (async (url: string, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return {
        status: 200,
        json: async () => ({ success: true, assessment }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const ok = await fetchStatutoryBlockers(
      'c01600070000102900000',
      { spatialContext: {} },
      { fetchImpl: okFetch, getToken: async () => 'firebase-jwt-abc', isOnline: () => true }
    );

    assert.ok(capturedUrl.endsWith('/api/permitwise/parcels/C01600070000102900000/blockers'));
    assert.strictEqual(capturedInit?.method, 'POST');
    assert.strictEqual(
      (capturedInit?.headers as Record<string, string>)['Authorization'],
      'Bearer firebase-jwt-abc'
    );
    assert.strictEqual(ok.kind, 'ok');
    if (ok.kind === 'ok') {
      assert.strictEqual(ok.assessment.verdict, 'INSUFFICIENT_EVIDENCE');
    }

    // Tampered CLEAR verdict is downgraded fail-closed
    const clearFetch = (async () => ({
      status: 200,
      json: async () => ({ success: true, assessment: { ...assessment, verdict: 'CLEAR' } }),
    })) as unknown as typeof fetch;
    const neverClear = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      { fetchImpl: clearFetch, getToken: async () => 'tok', isOnline: () => true }
    );
    assert.strictEqual(neverClear.kind, 'ok');
    if (neverClear.kind === 'ok') {
      assert.strictEqual(neverClear.assessment.verdict, 'INSUFFICIENT_EVIDENCE');
    }

    const unauth = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      {
        fetchImpl: (async () => ({
          status: 401,
          json: async () => ({ error: 'Token expired' }),
        })) as unknown as typeof fetch,
        getToken: async () => 'tok',
        isOnline: () => true,
      }
    );
    assert.strictEqual(unauth.kind, 'unauthorized');

    const forbidden = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      {
        fetchImpl: (async () => ({
          status: 403,
          json: async () => ({ error: 'Forbidden' }),
        })) as unknown as typeof fetch,
        getToken: async () => 'tok',
        isOnline: () => true,
      }
    );
    assert.strictEqual(forbidden.kind, 'forbidden');

    const serverErr = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      {
        fetchImpl: (async () => ({
          status: 500,
          json: async () => ({ error: 'Boom' }),
        })) as unknown as typeof fetch,
        getToken: async () => 'tok',
        isOnline: () => true,
      }
    );
    assert.strictEqual(serverErr.kind, 'error');

    const offline = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      {
        fetchImpl: okFetch,
        getToken: async () => 'tok',
        isOnline: () => false,
      }
    );
    assert.strictEqual(offline.kind, 'offline');
  });

  test('maps both TimeoutError and AbortError to the timeout error message', async () => {
    for (const errorName of ['TimeoutError', 'AbortError'] as const) {
      const outcome = await fetchStatutoryBlockers(
        'C01600070000102900000',
        {},
        {
          fetchImpl: (async () => {
            throw new DOMException(`Simulated ${errorName}`, errorName);
          }) as unknown as typeof fetch,
          getToken: async () => 'tok',
          isOnline: () => true,
        }
      );
      assert.strictEqual(outcome.kind, 'error');
      if (outcome.kind === 'error') {
        assert.strictEqual(outcome.status, null);
        assert.strictEqual(outcome.message, 'Statutory blocker screening timed out. Please retry.');
      }
    }

    const timedOut = await fetchStatutoryBlockers(
      'C01600070000102900000',
      {},
      {
        fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
            });
          })) as unknown as typeof fetch,
        getToken: async () => 'tok',
        isOnline: () => true,
        timeoutMs: 10,
      }
    );
    assert.strictEqual(timedOut.kind, 'error');
    if (timedOut.kind === 'error') {
      assert.strictEqual(timedOut.message, 'Statutory blocker screening timed out. Please retry.');
    }
  });
});
