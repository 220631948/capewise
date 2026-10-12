/**
 * ============================================================
 * FILE: src/lib/robustFetch.test.ts
 * PURPOSE:
 *   Unit test suite for robustFetch retry, body stream cancellation,
 *   and AbortSignal delay cancellation behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify immediate return on 200 OK
 *   - Verify AbortSignal cancellation aborts retry wait immediately
 *   - Verify unread response stream cancellation on retry
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { robustFetch } from './robustFetch';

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

  it('should abort retry delay immediately when signal is aborted', async () => {
    let bodyCanceled = false;
    globalThis.fetch = (async () => {
      const mockStream = new ReadableStream({
        cancel() {
          bodyCanceled = true;
        },
      });
      return new Response(mockStream, { status: 429 });
    }) as typeof fetch;

    const controller = new AbortController();
    const promise = robustFetch('https://example.com/api', { signal: controller.signal });

    setTimeout(() => controller.abort(), 20);

    await assert.rejects(promise);
    assert.equal(bodyCanceled, true);
  });
});
