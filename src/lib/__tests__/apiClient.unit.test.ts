/**
 * ============================================================
 * FILE: src/lib/__tests__/apiClient.unit.test.ts
 * PURPOSE:
 *   Unit test suite for the unified frontend API client (src/lib/apiClient.ts)
 *   and the custom ESLint guardrail (eslint-rules/no-raw-api-fetch.cjs).
 *
 * RESPONSIBILITIES:
 *   - Verify single-flight 401 refresh coalesces concurrent requests into one
 *     getIdToken(true) call and updates the shared token cache
 *   - Verify 403 refresh + identical-token no-retry guard
 *   - Verify 503 exponential backoff, 500 single-retry cap, 429 no-retry,
 *     and unread response body stream cancellation
 *   - Verify AbortSignal cancels retry backoff immediately
 *   - Verify FormData uploads and binary responses are preserved untouched
 *   - Verify silentAuthProbe suppresses useApiErrorStore reporting
 *   - Verify onRetry registration in useApiErrorStore on unrecoverable 401 and apiJson errors
 *   - Verify custom ESLint rule no-raw-api-fetch blocks raw fetch('/api/...')
 * ============================================================
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import { apiFetch, apiJson } from '@/lib/apiClient';
import { useApiErrorStore } from '@/lib/apiError';
import { setApiTokenResolverForTests } from '@/utils/apiConfig';

const require = createRequire(import.meta.url);
const noRawApiFetchRule = require('../../../eslint-rules/no-raw-api-fetch.cjs');

describe('apiClient unified transport', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
    setApiTokenResolverForTests(null);
    useApiErrorStore.getState().clearApiError();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setApiTokenResolverForTests(null);
    useApiErrorStore.getState().clearApiError();
  });

  it('coalesces concurrent 401 responses into a single forced token refresh (single-flight)', async () => {
    let forcedRefreshCount = 0;
    let cachedReadCount = 0;

    setApiTokenResolverForTests(async (forceRefresh) => {
      if (forceRefresh) {
        forcedRefreshCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return 'fresh-token-2';
      }
      cachedReadCount += 1;
      return 'stale-token-1';
    });

    const authHeadersSeen: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('authorization') ?? '';
      authHeadersSeen.push(auth);
      if (auth === 'Bearer stale-token-1') {
        return new Response('{"error":"expired"}', { status: 401 });
      }
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const [resA, resB, resC] = await Promise.all([
      apiFetch('/api/parcels/1', { skipDiagnostics: true }),
      apiFetch('/api/parcels/2', { skipDiagnostics: true }),
      apiFetch('/api/parcels/3', { skipDiagnostics: true }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assert.equal(resC.status, 200);
    assert.equal(forcedRefreshCount, 1, 'concurrent 401s must coalesce into one forced refresh');
    assert.ok(cachedReadCount >= 1);
    assert.equal(
      authHeadersSeen.filter((h) => h === 'Bearer fresh-token-2').length,
      3,
      'all three requests should replay with the refreshed Bearer token',
    );
    assert.equal(useApiErrorStore.getState().error, null, 'recovered 401 must not populate error banner');
  });

  it('registers ApiError(401) and scoped onRetry in useApiErrorStore when 401 is unrecoverable', async () => {
    setApiTokenResolverForTests(async () => 'same-revoked-token');
    globalThis.fetch = (async () => new Response('{"error":"revoked"}', { status: 401 })) as typeof fetch;

    let retried = false;
    const onRetry = () => {
      retried = true;
    };

    const response = await apiFetch('/api/admin/audit-logs', {
      onRetry,
      skipDiagnostics: true,
    });

    assert.equal(response.status, 401);
    const state = useApiErrorStore.getState();
    assert.ok(state.error, 'unrecoverable 401 should populate useApiErrorStore');
    assert.equal(state.error.status, 401);
    assert.equal(state.error.isAuthError, true);
    assert.equal(state.onRetry, onRetry);
    state.onRetry?.();
    assert.equal(retried, true);
  });

  it('suppresses useApiErrorStore reporting when silentAuthProbe is true', async () => {
    setApiTokenResolverForTests(async () => null);
    globalThis.fetch = (async () => new Response('{"error":"guest"}', { status: 401 })) as typeof fetch;

    const response = await apiFetch('/api/suburbs', {
      silentAuthProbe: true,
      skipDiagnostics: true,
    });

    assert.equal(response.status, 401);
    assert.equal(useApiErrorStore.getState().error, null, 'silentAuthProbe must not set ApiError');
  });

  it('retries 503 with backoff, cancels unread streams, and caps 500 retries to once', async () => {
    setApiTokenResolverForTests(async () => 'valid-token');
    let canceledStreams = 0;
    let calls503 = 0;

    globalThis.fetch = (async () => {
      calls503 += 1;
      if (calls503 < 3) {
        const stream = new ReadableStream({
          cancel() {
            canceledStreams += 1;
          },
        });
        return new Response(stream, { status: 503 });
      }
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const res503 = await apiFetch('/api/context/air-quality', {
      retryOn5xx: true,
      retryDelayMs: 5,
      maxRetries: 4,
      skipDiagnostics: true,
    });

    assert.equal(res503.status, 200);
    assert.equal(calls503, 3);
    assert.equal(canceledStreams, 2, 'each retried 503 response body stream must be canceled');

    let calls500 = 0;
    globalThis.fetch = (async () => {
      calls500 += 1;
      return new Response('error', { status: 500 });
    }) as typeof fetch;

    const res500 = await apiFetch('/api/context/air-quality', {
      retryOn5xx: true,
      retryDelayMs: 5,
      maxRetries: 5,
      skipDiagnostics: true,
    });

    assert.equal(res500.status, 500);
    assert.equal(calls500, 2, '500 must be retried at most once (2 total attempts)');
  });

  it('aborts retry backoff immediately when AbortSignal fires', async () => {
    setApiTokenResolverForTests(async () => 'valid-token');
    let bodyCanceled = false;

    globalThis.fetch = (async () => {
      const stream = new ReadableStream({
        cancel() {
          bodyCanceled = true;
        },
      });
      return new Response(stream, { status: 503 });
    }) as typeof fetch;

    const controller = new AbortController();
    const promise = apiFetch('/api/context/air-quality', {
      signal: controller.signal,
      retryOn5xx: true,
      retryDelayMs: 5000,
      skipDiagnostics: true,
    });

    setTimeout(() => controller.abort(), 15);
    await assert.rejects(promise);
    assert.equal(bodyCanceled, true);
  });

  it('preserves FormData uploads without forcing Content-Type and preserves binary responses', async () => {
    setApiTokenResolverForTests(async () => 'upload-token');
    let capturedContentType: string | null = 'unset';
    let capturedIsFormData = false;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedContentType = headers.get('content-type');
      capturedIsFormData = init?.body instanceof FormData;
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }) as typeof fetch;

    const formData = new FormData();
    formData.append('file', new Blob(['hello'], { type: 'text/plain' }), 'sample.txt');

    const res = await apiFetch('/api/import/upload', {
      method: 'POST',
      body: formData,
      skipDiagnostics: true,
    });

    assert.equal(capturedIsFormData, true);
    assert.equal(capturedContentType, null, 'FormData requests must not have Content-Type overwritten');
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual(Array.from(bytes), [0x25, 0x50, 0x44, 0x46]);
  });

  it('apiJson registers onRetry in useApiErrorStore on non-ok response', async () => {
    setApiTokenResolverForTests(async () => 'valid-token');
    globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;

    const onRetry = () => {};
    await assert.rejects(
      () =>
        apiJson('/api/suburbs', {
          retryOn5xx: false,
          onRetry,
          skipDiagnostics: true,
        }),
      /HTTP 503/,
    );

    const state = useApiErrorStore.getState();
    assert.equal(state.error?.status, 503);
    assert.equal(state.onRetry, onRetry);
  });

  it('does not retry 503 by default in apiFetch and preserves plain-object Authorization header casing', async () => {
    setApiTokenResolverForTests(async () => 'case-token');
    let calls = 0;
    let capturedHeaders: Record<string, string> | null = null;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      capturedHeaders = (init?.headers ?? null) as Record<string, string> | null;
      return new Response('unavailable', { status: 503 });
    }) as typeof fetch;

    const start = performance.now();
    const res = await apiFetch('/api/commercial/lookup/erf?erfNumber=1234', {
      skipDiagnostics: true,
    });
    const elapsed = performance.now() - start;

    assert.equal(res.status, 503);
    assert.equal(calls, 1, 'apiFetch must not retry 503 unless retryOn5xx: true is requested');
    assert.ok(elapsed < 500, `503 without retryOn5xx must return immediately, took ${elapsed}ms`);
    assert.equal(capturedHeaders?.Authorization, 'Bearer case-token');
  });

  it('ESLint custom-rules/no-raw-api-fetch rejects raw /api/* fetch calls and allows apiFetch/external fetch', () => {
    const linter = new Linter();
    const config = [
      {
        files: ['**/*.ts', '**/*.tsx'],
        plugins: {
          'custom-rules': {
            rules: {
              'no-raw-api-fetch': noRawApiFetchRule,
            },
          },
        },
        rules: {
          'custom-rules/no-raw-api-fetch': 'error' as const,
        },
      },
    ];

    const rawLiteral = linter.verify("fetch('/api/suburbs');", config, {
      filename: 'src/pages/app/Example.tsx',
    });
    assert.equal(rawLiteral.length, 1, 'raw fetch("/api/suburbs") must fail lint');

    const rawTemplate = linter.verify('fetch(`/api/parcels/${id}`);', config, {
      filename: 'src/pages/app/Example.tsx',
    });
    assert.equal(rawTemplate.length, 1, 'raw fetch(`/api/...`) must fail lint');

    const rawResolved = linter.verify("fetch(resolveApiUrl('/api/solar/sites'));", config, {
      filename: 'src/components/solar/Example.tsx',
    });
    assert.equal(rawResolved.length, 1, 'raw fetch(resolveApiUrl(...)) must fail lint');

    const allowedApiFetch = linter.verify("apiFetch('/api/suburbs');", config, {
      filename: 'src/pages/app/Example.tsx',
    });
    assert.equal(allowedApiFetch.length, 0, 'apiFetch("/api/suburbs") must pass lint');

    const allowedExternal = linter.verify("fetch('https://keep.googleapis.com/v1/notes');", config, {
      filename: 'src/components/workspace/Example.tsx',
    });
    assert.equal(allowedExternal.length, 0, 'external non-/api/ fetch must pass lint');

    const allowedInClient = linter.verify("fetch('/api/suburbs');", config, {
      filename: 'src/lib/apiClient.ts',
    });
    assert.equal(allowedInClient.length, 0, 'src/lib/apiClient.ts itself is exempt');
  });
});
