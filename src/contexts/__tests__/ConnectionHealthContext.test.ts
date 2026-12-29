/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthContext.test.ts
 * PURPOSE:
 *   Unit tests for the production `checkServiceHealth` probe runner and
 *   `resolveProbeErrorMessage` exported by `ConnectionHealthContext.tsx`.
 *   Verifies fail-closed Firestore reachability, timeout timer cleanup,
 *   REST/CoCT probe handling, and transport error classification.
 *
 * RESPONSIBILITIES:
 *   - Exercise `checkServiceHealth` directly with injected Firestore/fetch mocks
 *   - Verify `permission-denied` and `not-found` confirm Firestore reachability
 *   - Verify `unavailable`, 3000ms timeouts, and unexpected errors fail closed to `offline`
 *   - Verify REST transport exceptions (`TypeError`, `TimeoutError`, `AbortError`) report `offline`
 *   - Verify `degraded` is preserved for slow Firestore probes (>2500ms) and CoCT 200 JSON errors
 *
 * ARCHITECTURE ROLE:
 *   Regression suite guarding client health probe accuracy (`npm run test:health`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../ConnectionHealthContext.tsx (`checkServiceHealth`, `resolveProbeErrorMessage`, `ServiceHealth`)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed duplicated local `runCheckService` helper; imported production
 *     `checkServiceHealth` directly and added fail-closed tests for Firestore `unavailable`,
 *     3000ms timeout + timer cleanup, `not-found`, and REST `TypeError`/DNS/timeout exceptions.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkServiceHealth,
  resolveProbeErrorMessage,
  type ServiceHealth,
} from '../ConnectionHealthContext.tsx';

function makeFirestoreService(overrides: Partial<ServiceHealth> = {}): ServiceHealth {
  return {
    id: 'firestore',
    name: 'Firebase Database',
    endpoint: 'Firestore',
    status: 'operational',
    lastChecked: null,
    ...overrides,
  };
}

function makeRestService(overrides: Partial<ServiceHealth> = {}): ServiceHealth {
  return {
    id: 'open-basemap',
    name: 'Open MapGL Tile Services',
    endpoint: '/api/health',
    status: 'operational',
    lastChecked: null,
    ...overrides,
  };
}

describe('checkServiceHealth — Firestore probes', () => {
  it('returns operational with no errorMessage on fast success', async () => {
    const nowMs = 100;
    const result = await checkServiceHealth(
      makeFirestoreService({ errorMessage: 'stale error' }),
      {
        probeFirestore: async () => ({ exists: () => true }),
        now: () => nowMs,
      },
    );

    assert.equal(result.status, 'operational');
    assert.equal(result.errorMessage, undefined);
    assert.ok(result.lastChecked instanceof Date);
  });

  it('returns degraded with no errorMessage when reachable latency exceeds 2500ms', async () => {
    let nowMs = 100;
    const result = await checkServiceHealth(makeFirestoreService(), {
      probeFirestore: async () => {
        nowMs += 2600;
        return { exists: () => true };
      },
      now: () => nowMs,
    });

    assert.equal(result.status, 'degraded');
    assert.equal(result.errorMessage, undefined);
  });

  it('treats permission-denied and not-found under 2500ms as operational with no errorMessage', async () => {
    for (const code of ['permission-denied', 'not-found'] as const) {
      let nowMs = 500;
      const result = await checkServiceHealth(makeFirestoreService(), {
        probeFirestore: async () => {
          nowMs += 120;
          const err = new Error(`Simulated ${code}`) as Error & { code?: string };
          err.code = code;
          throw err;
        },
        now: () => nowMs,
      });

      assert.equal(result.status, 'operational', `${code} should report operational`);
      assert.equal(result.errorMessage, undefined, `${code} should clear errorMessage`);
    }
  });

  it('treats permission-denied over 2500ms as degraded with no errorMessage', async () => {
    let nowMs = 100;
    const result = await checkServiceHealth(makeFirestoreService(), {
      probeFirestore: async () => {
        nowMs += 2700;
        const err = new Error('Permission denied') as Error & { code?: string };
        err.code = 'permission-denied';
        throw err;
      },
      now: () => nowMs,
    });

    assert.equal(result.status, 'degraded');
    assert.equal(result.errorMessage, undefined);
  });

  it('classifies Firestore unavailable error as offline with non-empty errorMessage', async () => {
    const result = await checkServiceHealth(makeFirestoreService(), {
      probeFirestore: async () => {
        const err = new Error('Failed to get document because the client is offline.') as Error & {
          code?: string;
        };
        err.code = 'unavailable';
        throw err;
      },
      now: () => 100,
    });

    assert.equal(result.status, 'offline');
    assert.equal(
      result.errorMessage,
      'Failed to get document because the client is offline.',
    );
  });

  it('classifies Firestore probe exceeding 3000ms as offline with timeout errorMessage', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });

    const probePromise = checkServiceHealth(makeFirestoreService(), {
      probeFirestore: () => new Promise(() => {}),
      now: () => 100,
    });

    t.mock.timers.tick(3000);
    const result = await probePromise;

    assert.equal(result.status, 'offline');
    assert.equal(result.errorMessage, 'Probe timed out');
  });

  it('clears the 3000ms timeout timer once getDocFromServer settles', async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    let clearedCount = 0;

    (globalThis as { setTimeout: typeof setTimeout }).setTimeout = ((
      fn: (...args: unknown[]) => void,
      ms?: number,
    ) => originalSetTimeout(fn, ms)) as typeof setTimeout;
    (globalThis as { clearTimeout: typeof clearTimeout }).clearTimeout = ((
      id?: ReturnType<typeof setTimeout>,
    ) => {
      clearedCount += 1;
      return originalClearTimeout(id);
    }) as typeof clearTimeout;

    try {
      const result = await checkServiceHealth(makeFirestoreService(), {
        probeFirestore: async () => ({ exists: () => true }),
        now: () => 100,
      });

      assert.equal(result.status, 'operational');
      assert.equal(clearedCount, 1, 'timeout handle must be cleared on settle');
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  });

  it('classifies unexpected Firestore internal errors as offline with errorMessage', async () => {
    const result = await checkServiceHealth(makeFirestoreService(), {
      probeFirestore: async () => {
        const err = new Error('Internal error') as Error & { code?: string };
        err.code = 'internal';
        throw err;
      },
      now: () => 100,
    });

    assert.equal(result.status, 'offline');
    assert.equal(result.errorMessage, 'Internal error');
  });
});

describe('checkServiceHealth — REST probes', () => {
  it('returns operational on standard HTTP 200 OK', async () => {
    const mockFetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      clone: () => ({
        json: async () => ({ status: 'ok' }),
      }),
    })) as unknown as typeof fetch;

    const result = await checkServiceHealth(makeRestService(), {
      fetchImpl: mockFetch,
    });

    assert.equal(result.status, 'operational');
    assert.equal(result.httpCode, 200);
    assert.equal(result.errorMessage, undefined);
  });

  it('returns degraded on CoCT EGISViewer HTTP 200 JSON error (499 Token Required / 500 not started)', async () => {
    const cases = [
      { code: 499, message: 'Token Required' },
      { code: 500, message: 'Service not started' },
    ];

    for (const errorPayload of cases) {
      const service = makeRestService({
        id: 'cct-parcels',
        name: 'CCT Cadastral Parcels',
        endpoint: 'https://gis.capetown.gov.za/agserver/rest/services/parcels/MapServer?f=json',
      });

      const mockFetch = (async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        clone: () => ({
          json: async () => ({ error: errorPayload }),
        }),
      })) as unknown as typeof fetch;

      const result = await checkServiceHealth(service, {
        fetchImpl: mockFetch,
      });

      assert.equal(result.status, 'degraded');
      assert.equal(result.httpCode, 200);
      assert.ok(result.errorMessage?.includes(String(errorPayload.code)));
      assert.ok(result.errorMessage?.includes(errorPayload.message));
    }
  });

  it('returns offline on HTTP non-2xx error status', async () => {
    const mockFetch = (async () => ({
      ok: false,
      status: 500,
    })) as unknown as typeof fetch;

    const result = await checkServiceHealth(makeRestService(), {
      fetchImpl: mockFetch,
    });

    assert.equal(result.status, 'offline');
    assert.equal(result.httpCode, 500);
    assert.equal(result.errorMessage, 'HTTP 500');
  });

  it('classifies thrown REST TypeError, TimeoutError, and AbortError as offline', async () => {
    const cases: Array<{ label: string; error: Error; expectedMessage: string }> = [
      {
        label: 'TypeError (Failed to fetch / DNS / connection refused)',
        error: new TypeError('Failed to fetch'),
        expectedMessage: 'Failed to fetch',
      },
      {
        label: 'TimeoutError',
        error: new DOMException('Timed out', 'TimeoutError'),
        expectedMessage: 'Probe timed out',
      },
      {
        label: 'AbortError',
        error: new DOMException('Aborted', 'AbortError'),
        expectedMessage: 'Probe timed out',
      },
    ];

    for (const { label, error, expectedMessage } of cases) {
      const mockFetch = (async () => {
        throw error;
      }) as unknown as typeof fetch;

      const result = await checkServiceHealth(makeRestService(), {
        fetchImpl: mockFetch,
      });

      assert.equal(result.status, 'offline', `${label} must report offline`);
      assert.equal(result.errorMessage, expectedMessage);
      assert.equal(result.errorMessage, resolveProbeErrorMessage(error));
    }
  });
});

describe('resolveProbeErrorMessage', () => {
  it('normalizes timeout/abort, standard Error, and unknown values', () => {
    assert.equal(
      resolveProbeErrorMessage(new DOMException('Timed out', 'TimeoutError')),
      'Probe timed out',
    );
    assert.equal(
      resolveProbeErrorMessage(new DOMException('Aborted', 'AbortError')),
      'Probe timed out',
    );
    assert.equal(resolveProbeErrorMessage(new Error('ECONNRESET')), 'ECONNRESET');
    assert.equal(resolveProbeErrorMessage(null), 'Network probe failed');
  });
});
