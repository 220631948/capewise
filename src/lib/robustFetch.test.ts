import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { robustFetch } from './robustFetch';

describe('robustFetch', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
  });

  it('should return successful response on first attempt', async () => {
    const mockResponse = new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    globalThis.fetch = vi.fn().mockResolvedValue(mockResponse);

    const promise = robustFetch('https://example.com/api');
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(200);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('should retry on 429 status code and cancel non-ok response stream body', async () => {
    let bodyCanceled = false;
    const mockStream = new ReadableStream({
      cancel() {
        bodyCanceled = true;
      }
    });

    const mock429 = new Response(mockStream, { status: 429 });
    const mock200 = new Response(JSON.stringify({ ok: true }), { status: 200 });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mock429)
      .mockResolvedValueOnce(mock200);

    globalThis.fetch = fetchMock;

    const promise = robustFetch('https://example.com/api');
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyCanceled).toBe(true);
  });

  it('should abort retry delay immediately when signal is aborted', async () => {
    const mock429 = new Response('Too Many Requests', { status: 429 });
    globalThis.fetch = vi.fn().mockResolvedValue(mock429);

    const controller = new AbortController();
    const promise = robustFetch('https://example.com/api', { signal: controller.signal });

    // Abort signal while waiting
    controller.abort();

    await expect(promise).rejects.toThrow();
  });

  it('should limit 500 retries to at most once', async () => {
    const mock500_1 = new Response('Internal Error 1', { status: 500 });
    const mock500_2 = new Response('Internal Error 2', { status: 500 });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mock500_1)
      .mockResolvedValueOnce(mock500_2);

    globalThis.fetch = fetchMock;

    const promise = robustFetch('https://example.com/api');
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
