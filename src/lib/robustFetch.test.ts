/**
 * ============================================================
 * FILE: src/lib/robustFetch.test.ts
 * PURPOSE:
 *   Unit test suite for robustFetch retry, body stream cancellation,
 *   and AbortSignal delay cancellation behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify immediate return on 200 OK
 *   - Verify 429 is returned as-is with NO retry and NO backoff wait
 *   - Verify AbortSignal cancellation aborts retry wait immediately
 *   - Verify unread response stream cancellation on retry
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { format } from 'node:util';
import { fetchJson, robustFetch } from './robustFetch';

describe('robustFetch', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('should return successful response on first attempt', async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const response = await robustFetch('https://example.com/api');
    assert.equal(response.status, 200);
    assert.equal(callCount, 1);
  });

  it('does not retry 429 (proxy rate-limit must not storm)', async () => {
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount++;
      return new Response(JSON.stringify({ error: 'rate limited' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const start = performance.now();
    const response = await robustFetch('https://example.com/api');
    const elapsed = performance.now() - start;

    assert.equal(response.status, 429);
    assert.equal(callCount, 1, '429 must not be retried');
    // A retry would first wait RETRY_DELAY_MS (2000ms) of backoff.
    assert.ok(elapsed < 1000, `429 must return without a backoff wait, took ${elapsed}ms`);
  });

  it('should abort retry delay immediately when signal is aborted', async () => {
    let bodyCanceled = false;
    globalThis.fetch = (async () => {
      const mockStream = new ReadableStream({
        cancel() {
          bodyCanceled = true;
        },
      });
      // 503 keeps this test on the retrying path (429 is no longer retried).
      return new Response(mockStream, { status: 503 });
    }) as typeof fetch;

    const controller = new AbortController();
    const promise = robustFetch('https://example.com/api', { signal: controller.signal });

    setTimeout(() => controller.abort(), 20);

    await assert.rejects(promise);
    assert.equal(bodyCanceled, true);
  });

  it('sanitizes url, contentType, and response preview in fetchJson error logs without format expansion', async () => {
    const loggedErrors: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      loggedErrors.push(format(...args));
    };

    try {
      const injectedUrl = 'https://example.com/api?q=%s%d%o\r\n[FORGED]';
      const injectedContentType = 'text/html; %s\r\nforged-header';
      const injectedBody = '<html>%s %d %o\r\n\u001B[31mINJECTED\u001B[0m</html>';

      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          headers: {
            get: (name: string) => (name.toLowerCase() === 'content-type' ? injectedContentType : null),
          },
          text: async () => injectedBody,
        }) as unknown as Response) as typeof fetch;

      await assert.rejects(fetchJson(injectedUrl));

      assert.equal(loggedErrors.length, 1);
      assert.equal(loggedErrors[0].includes('\r'), false);
      assert.equal(loggedErrors[0].includes('\n'), false);
      assert.equal(loggedErrors[0].includes('\u001B'), false);
      assert.ok(loggedErrors[0].includes('Expected JSON but got text/html; %s forged-header'));
      assert.ok(loggedErrors[0].includes('https://example.com/api?q=%s%d%o [FORGED]'));
      assert.ok(loggedErrors[0].includes('<html>%s %d %o INJECTED</html>'));
    } finally {
      console.error = originalError;
    }
  });

  it('sanitizes url and malformed JSON preview in fetchJson parse error logs', async () => {
    const loggedCalls: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      loggedCalls.push(args);
    };

    try {
      const injectedUrl = 'https://example.com/json?x=%o\r\n[LINE2]';
      const malformedBody = '{bad %s %d\r\njson}';

      globalThis.fetch = (async () =>
        new Response(malformedBody, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch;

      await assert.rejects(fetchJson(injectedUrl));

      assert.equal(loggedCalls.length, 1);
      const formattedMessage = format(loggedCalls[0][0], loggedCalls[0][1], loggedCalls[0][2]);
      assert.equal(formattedMessage.includes('\r'), false);
      assert.equal(formattedMessage.includes('\n'), false);
      assert.ok(formattedMessage.includes('Failed to parse JSON from https://example.com/json?x=%o [LINE2]'));
      assert.ok(formattedMessage.includes('Preview: {bad %s %d json}'));
    } finally {
      console.error = originalError;
    }
  });
});
